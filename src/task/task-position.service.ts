import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { MoveTaskDto } from './dto/move-task-dto';
import { lockBoards } from './board-lock';
import { recordTaskChanges, snapshotTask } from './task-activity';
import { settleStart } from './task-dates';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { isPositionKey, keyBetween, spreadKeys } from './position-key';
import {
  MOVE_FORBIDDEN,
  RECURRING_STAYS_ON_BOARD,
  TASK_NOT_FOUND,
  TaskAccessService,
} from './task-access.service';
import { TaskAssignService } from './task-assign.service';

export const NEIGHBOUR_NOT_ON_BOARD =
  API_CONTRACT.boards.messages.neighbourNotOnBoard;

/** API_CONTRACT.boards.fields.moved */
export interface MovedTask {
  task_id: string;
  /** Null (with `position`) once the task is in no project. */
  project_id: string | null;
  position: string | null;
  assignee_id: string | null;
}

interface BoardRow {
  task_id: string;
  position: string | null;
  status: string;
}

export interface KeyedRow {
  task_id: string;
  position: string;
}

/** Past this length a midpoint is not stored: the board is respaced instead. */
export const MAX_KEY_LENGTH = 32;

/** 409 when a move keeps losing the race (shown as is, also over MCP). */
export const BOARD_CHANGED = 'The task changed boards while moving. Try again.';

/** Tries when the task changes boards while the locks are being taken. */
const MOVE_TRIES = 3;

const isDone = (status: string) => status === 'Complete';

/**
 * Where the moved task lands among the other tasks of its group (open or
 * Complete, each in board order, without the moved task): right after
 * `beforeId`, else right before `afterId`, else at the top (`beforeId` wins
 * when both are sent). A neighbour from the other group (`others`) is past
 * the group's edge, so the task goes to that edge: the bottom for an open
 * task (Complete shows below), the top for a Complete one. Returns the
 * neighbour keys, or null when a sent id is not on the board. Pure.
 */
export function landingSlot(
  group: KeyedRow[],
  beforeId?: string,
  afterId?: string,
  others: ReadonlySet<string> = new Set(),
  edge: 'top' | 'bottom' = 'bottom',
): { lo: string | null; hi: string | null } | null {
  const at = (id: string) => group.findIndex((r) => r.task_id === id);
  const known = (id: string) => at(id) >= 0 || others.has(id);
  if (beforeId !== undefined && !known(beforeId)) return null;
  if (afterId !== undefined && !known(afterId)) return null;
  const top = { lo: null, hi: group[0]?.position ?? null };
  const bottom = { lo: group[group.length - 1]?.position ?? null, hi: null };
  const sent = beforeId ?? afterId;
  if (sent !== undefined && others.has(sent))
    return edge === 'top' ? top : bottom;
  if (beforeId !== undefined) {
    const i = at(beforeId);
    return { lo: group[i].position, hi: group[i + 1]?.position ?? null };
  }
  if (afterId !== undefined) {
    const i = at(afterId);
    return { lo: group[i - 1]?.position ?? null, hi: group[i].position };
  }
  return top;
}

/**
 * Every key valid, at most MAX_KEY_LENGTH long and strictly increasing (no
 * ties, nothing out of order).
 */
export function keysHealthy(rows: { position: string | null }[]): boolean {
  return rows.every(
    (r, i) =>
      isPositionKey(r.position) &&
      r.position.length <= MAX_KEY_LENGTH &&
      (i === 0 || (rows[i - 1].position as string) < r.position),
  );
}

/**
 * Narrows a group's slot to a gap no key on the board uses: cards of the
 * other status group can sit between the group's neighbours. Keeps the
 * card next to its group neighbour (just above `hi`, else just below `lo`).
 * `board` is the whole board in key order with distinct keys.
 */
export function freeSlot(
  board: { position: string }[],
  slot: { lo: string | null; hi: string | null },
): { lo: string | null; hi: string | null } {
  const inside = board
    .map((r) => r.position)
    .filter(
      (k) =>
        (slot.lo === null || k > slot.lo) && (slot.hi === null || k < slot.hi),
    );
  if (!inside.length) return slot;
  return slot.hi !== null
    ? { lo: inside[inside.length - 1], hi: slot.hi }
    : { lo: slot.lo, hi: inside[0] };
}

/** Field edits that may ride along with a project change (MCP update_task). */
export interface TaskFieldEdits {
  title?: string;
  description?: string | null;
  due_date?: Date | string | null;
  priority?: string;
}

interface LockedRow {
  project_id: string | null;
  status: string;
  templateId: number | null;
}

class BoardChanged extends Error {}

/** Runs `fn` again (up to MOVE_TRIES) when the task changed boards mid-lock. */
async function retryOnBoardChange<T>(fn: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof BoardChanged)) throw e;
      if (tries >= MOVE_TRIES) throw new ConflictException(BOARD_CHANGED);
    }
  }
}

/**
 * FEAT-15a: manual order on a board and moving between boards. One
 * transaction that takes the board locks of the source and the target in a
 * fixed order (board-lock.ts), then the task's row, then checks access on
 * what it locked: the task can't change boards, be deleted or be assigned
 * mid-move. The first reorder of a board (or a board whose keys are missing,
 * tied or too long) gives every task a key in today's order (nulls first,
 * newest first); after that a move writes one row. Renumbering leaves
 * updatedAt alone.
 */
@Injectable()
export class TaskPositionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
  ) {}

  async move(
    taskId: string,
    dto: MoveTaskDto,
    userId: string,
  ): Promise<MovedTask> {
    const { projectId } = dto;
    if (projectId === null) {
      await this.setProject(taskId, null, userId);
      return {
        task_id: taskId,
        project_id: null,
        position: null,
        assignee_id: null,
      };
    }
    const { moved, from } = await retryOnBoardChange(() =>
      this.moveOnce(taskId, { ...dto, projectId }, userId),
    );
    this.assign.tasksChanged(from, userId);
    if (from !== projectId) this.assign.tasksChanged(projectId, userId);
    return moved;
  }

  /**
   * Moves a task into a project, or out of any (null): MCP update_task. As
   * FEAT-09a, only its creator, into a project they own or are a member of;
   * a move to another project clears the assignee and the old board's order
   * key (the task shows at the top of the new board). Same locks as `move`.
   * `edits` are saved in the same transaction, so a rejected move saves
   * nothing.
   */
  async setProject(
    taskId: string,
    projectId: string | null,
    userId: string,
    edits: TaskFieldEdits = {},
  ): Promise<void> {
    const from = await retryOnBoardChange(async () => {
      const seen = await this.access.assertCanUseTask(taskId, userId);
      return this.dataSource.transaction(async (m) => {
        const { row, task } = await this.lockTask(
          m,
          taskId,
          userId,
          seen.project_id,
          projectId,
        );
        if (!task.isCreator) throw new ForbiddenException(MOVE_FORBIDDEN);
        if (projectId !== task.project_id && row.templateId !== null)
          throw new BadRequestException(RECURRING_STAYS_ON_BOARD);
        if (projectId !== null)
          await this.access.assertCanUseProject(projectId, userId, m);
        const before = await snapshotTask(m, taskId);
        const changes = Object.fromEntries(
          Object.entries(edits).filter(([, v]) => v !== undefined),
        );
        if (Object.keys(changes).length)
          await m.update(TaskInstanceEntity, { task_id: taskId }, changes);
        if ('due_date' in changes) await settleStart(m, taskId);
        const [, affected]: [unknown, number] = await m.query(
          `UPDATE "task_instance_entity"
              SET "assignee_id" = CASE WHEN "project_id" IS DISTINCT FROM $1
                                       THEN NULL ELSE "assignee_id" END,
                  "position" = CASE WHEN "project_id" IS DISTINCT FROM $1
                                    THEN NULL ELSE "position" END,
                  "project_id" = $1, "updatedAt" = CURRENT_TIMESTAMP
            WHERE "task_id" = $2 AND "user_id" = $3 AND "deletedAt" IS NULL`,
          [projectId, taskId, userId],
        );
        if (!affected) throw new NotFoundException(TASK_NOT_FOUND);
        await recordTaskChanges(m, taskId, userId, before);
        return task.project_id;
      });
    });
    this.assign.tasksChanged(from, userId);
    if (projectId !== from) this.assign.tasksChanged(projectId, userId);
  }

  /**
   * Takes the board locks of `from` and `to` (sorted), then the task's row,
   * then re-checks access on what is locked. BoardChanged when the task left
   * `from` before the locks were held; 404 when it was deleted.
   */
  private async lockTask(
    m: EntityManager,
    taskId: string,
    userId: string,
    from: string | null,
    to: string | null,
  ) {
    await lockBoards(m, [from, to]);
    const [row]: LockedRow[] = await m.query(
      `SELECT "project_id", "status", "templateId" FROM "task_instance_entity"
        WHERE "task_id" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
      [taskId],
    );
    if (!row) throw new NotFoundException(TASK_NOT_FOUND);
    if (row.project_id !== from) throw new BoardChanged();
    const task = await this.access.assertCanUseTask(taskId, userId, {
      manager: m,
    });
    return { row, task };
  }

  private async moveOnce(
    taskId: string,
    dto: MoveTaskDto & { projectId: string },
    userId: string,
  ): Promise<{ moved: MovedTask; from: string | null }> {
    const target = dto.projectId;
    // Unlocked read, only to know which source board to lock.
    const seen = await this.access.assertCanUseTask(taskId, userId);
    return this.dataSource.transaction(async (m) => {
      const { row, task } = await this.lockTask(
        m,
        taskId,
        userId,
        seen.project_id,
        target,
      );
      if (dto.beforeId === taskId || dto.afterId === taskId)
        throw new BadRequestException(NEIGHBOUR_NOT_ON_BOARD);
      if (task.project_id !== target) {
        if (!task.isCreator) throw new ForbiddenException(MOVE_FORBIDDEN);
        if (row.templateId !== null)
          throw new BadRequestException(RECURRING_STAYS_ON_BOARD);
        await this.access.assertCanUseProject(target, userId, m);
      }
      const board = await this.keyedBoard(m, target, taskId);
      const done = isDone(row.status);
      const group = board.filter((r) => isDone(r.status) === done);
      const others = new Set(
        board.filter((r) => isDone(r.status) !== done).map((r) => r.task_id),
      );
      const slot = landingSlot(
        group,
        dto.beforeId,
        dto.afterId,
        others,
        done ? 'top' : 'bottom',
      );
      if (!slot) throw new BadRequestException(NEIGHBOUR_NOT_ON_BOARD);
      // A key no card on the board has, in either status group.
      const gap = freeSlot(board, slot);
      let position = keyBetween(gap.lo, gap.hi);
      if (position.length > MAX_KEY_LENGTH)
        position = await this.respaceAround(m, target, board, gap);
      const before = await snapshotTask(m, taskId);
      const [rows]: [MovedTask[], number] = await m.query(
        `UPDATE "task_instance_entity"
            SET "assignee_id" = CASE WHEN "project_id" IS DISTINCT FROM $1
                                     THEN NULL ELSE "assignee_id" END,
                "project_id" = $1, "position" = $2,
                "updatedAt" = CURRENT_TIMESTAMP
          WHERE "task_id" = $3 AND "deletedAt" IS NULL
          RETURNING "task_id", "project_id", "position", "assignee_id"`,
        [target, position, taskId],
      );
      if (!rows[0]) throw new NotFoundException(TASK_NOT_FOUND);
      await recordTaskChanges(m, taskId, userId, before);
      return { moved: rows[0], from: task.project_id };
    });
  }

  /**
   * The board's other tasks in key order, every one with a valid, distinct
   * key: when any is missing, invalid or tied, all get evenly spaced keys in
   * today's order first. Runs under the board's lock.
   */
  private async keyedBoard(
    m: EntityManager,
    projectId: string,
    excludeTaskId: string,
  ): Promise<(KeyedRow & { status: string })[]> {
    const rows: BoardRow[] = await m.query(
      `SELECT "task_id", "position", "status" FROM "task_instance_entity"
        WHERE "project_id" = $1 AND "deletedAt" IS NULL AND "task_id" <> $2
        ORDER BY "position" ASC NULLS FIRST, "createdAt" DESC, "task_id" ASC`,
      [projectId, excludeTaskId],
    );
    if (keysHealthy(rows)) return rows as (KeyedRow & { status: string })[];
    const keys = spreadKeys(rows.length);
    await this.writeKeys(
      m,
      projectId,
      rows.map((r) => r.task_id),
      keys,
    );
    return rows.map((r, i) => ({ ...r, position: keys[i] }));
  }

  /**
   * The slot is too narrow for a short key: respaces the whole board with the
   * moved task at its slot and returns the moved task's new key.
   */
  private async respaceAround(
    m: EntityManager,
    projectId: string,
    board: KeyedRow[],
    slot: { lo: string | null; hi: string | null },
  ): Promise<string> {
    const at =
      slot.lo !== null
        ? board.findIndex((r) => r.position === slot.lo) + 1
        : slot.hi !== null
          ? board.findIndex((r) => r.position === slot.hi)
          : board.length;
    const keys = spreadKeys(board.length + 1);
    const mine = keys.splice(at, 1)[0];
    await this.writeKeys(
      m,
      projectId,
      board.map((r) => r.task_id),
      keys,
    );
    return mine;
  }

  private async writeKeys(
    m: EntityManager,
    projectId: string,
    ids: string[],
    keys: string[],
  ): Promise<void> {
    if (!ids.length) return;
    await m.query(
      `UPDATE "task_instance_entity" t SET "position" = v."position"
         FROM unnest($1::varchar[], $2::varchar[]) AS v("task_id", "position")
        WHERE t."task_id" = v."task_id" AND t."project_id" = $3
          AND t."deletedAt" IS NULL`,
      [ids, keys, projectId],
    );
  }
}
