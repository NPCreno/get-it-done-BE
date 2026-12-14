import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { MoveTaskDto } from './dto/move-task-dto';
import { keyBetween, spreadKeys } from './position-key';
import { MOVE_FORBIDDEN, TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';

export const NEIGHBOUR_NOT_ON_BOARD =
  API_CONTRACT.boards.messages.neighbourNotOnBoard;

/** API_CONTRACT.boards.fields.moved */
export interface MovedTask {
  task_id: string;
  project_id: string;
  position: string;
  assignee_id: string | null;
}

interface BoardRow {
  task_id: string;
  position: string | null;
}

/**
 * Where the moved task lands among the other tasks of the board (in board
 * order, without the moved task): right after `beforeId`, else right before
 * `afterId`, else at the top (`beforeId` wins when both are sent). Returns
 * the neighbour keys, or null when a sent id is not on the board. Pure.
 */
export function landingSlot(
  board: { task_id: string; position: string }[],
  beforeId?: string,
  afterId?: string,
): { lo: string | null; hi: string | null } | null {
  const at = (id: string) => board.findIndex((r) => r.task_id === id);
  if (afterId !== undefined && at(afterId) < 0) return null;
  if (beforeId !== undefined) {
    const i = at(beforeId);
    if (i < 0) return null;
    return { lo: board[i].position, hi: board[i + 1]?.position ?? null };
  }
  if (afterId !== undefined) {
    const i = at(afterId);
    return { lo: board[i - 1]?.position ?? null, hi: board[i].position };
  }
  return { lo: null, hi: board[0]?.position ?? null };
}

/**
 * FEAT-15a: manual order on a board and moving between boards. One
 * transaction, serialised per target board by an advisory lock, so two drags
 * on the same board never get the same key. The first reorder of a board
 * gives every task a key in today's order (nulls first, newest first); after
 * that a move writes one row. Renumbering leaves updatedAt alone.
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
    const target = dto.projectId;
    if (dto.beforeId === taskId || dto.afterId === taskId)
      throw new BadRequestException(NEIGHBOUR_NOT_ON_BOARD);
    const { moved, from } = await this.dataSource.transaction(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `board:${target}`,
      ]);
      const task = await this.access.assertCanUseTask(taskId, userId, {
        manager: m,
      });
      if (task.project_id !== target) {
        if (!task.isCreator) throw new ForbiddenException(MOVE_FORBIDDEN);
        await this.access.assertCanUseProject(target, userId, m);
      }
      const board = await this.keyedBoard(m, target, taskId);
      const slot = landingSlot(board, dto.beforeId, dto.afterId);
      if (!slot) throw new BadRequestException(NEIGHBOUR_NOT_ON_BOARD);
      const position = keyBetween(slot.lo, slot.hi);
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
      return { moved: rows[0], from: task.project_id };
    });
    this.assign.tasksChanged(from, userId);
    if (from !== target) this.assign.tasksChanged(target, userId);
    return moved;
  }

  /**
   * The board's other tasks in board order, every one with a key: when any
   * has none yet, all get evenly spaced keys in today's order first.
   */
  private async keyedBoard(
    m: EntityManager,
    projectId: string,
    excludeTaskId: string,
  ): Promise<{ task_id: string; position: string }[]> {
    const rows: BoardRow[] = await m.query(
      `SELECT "task_id", "position" FROM "task_instance_entity"
        WHERE "project_id" = $1 AND "deletedAt" IS NULL AND "task_id" <> $2
        ORDER BY "position" ASC NULLS FIRST, "createdAt" DESC, "task_id" ASC`,
      [projectId, excludeTaskId],
    );
    if (rows.every((r) => r.position !== null))
      return rows as { task_id: string; position: string }[];
    const keys = spreadKeys(rows.length);
    await m.query(
      `UPDATE "task_instance_entity" t SET "position" = v."position"
         FROM unnest($1::varchar[], $2::varchar[]) AS v("task_id", "position")
        WHERE t."task_id" = v."task_id"`,
      [rows.map((r) => r.task_id), keys],
    );
    return rows.map((r, i) => ({ task_id: r.task_id, position: keys[i] }));
  }
}
