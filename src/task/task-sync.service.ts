import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { TrashService } from 'src/trash/trash.service';
import { RecordClashDto } from './dto/task-sync-dto';
import { TaskAccessService } from './task-access.service';
import { snapshotTask } from './task-activity';
import { TaskAssignService } from './task-assign.service';

const S = API_CONTRACT.sync;

/** The history lines a change to each field writes. */
const LINES: Record<RecordClashDto['field'], string[]> = {
  title: ['title'],
  priority: ['priority'],
  description: ['description', 'check'],
  dates: ['due', 'dates'],
};

export interface TaskNow {
  task_id: string;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  due_date: string | null;
  start_date: string | null;
  /** The last change of each kind, by someone else. */
  changes: { kind: string; username: string | null; at: Date }[];
  /** Null while it isn't in the trash. */
  trashed: {
    username: string | null;
    mine: boolean;
    at: Date;
    can_restore: boolean;
  } | null;
}

/**
 * FEAT-35: what a device needs to send the changes it kept while offline: the
 * task as it is now (also in the trash), a line for a value that wasn't used,
 * and a way back for a task someone deleted meanwhile.
 */
@Injectable()
export class TaskSyncService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
    private readonly trash: TrashService,
  ) {}

  async now(taskId: string, userId: string): Promise<TaskNow> {
    await this.access.assertCanUseTask(taskId, userId, { withDeleted: true });
    const m = this.dataSource.manager;
    const task = (await snapshotTask(m, taskId))!;
    const changes: TaskNow['changes'] = await m.query(
      `SELECT DISTINCT ON (a."kind") a."kind", u."username", a."created_at" AS "at"
         FROM "task_activity" a
         LEFT JOIN "users" u ON u."user_id" = a."user_id"
        WHERE a."task_id" = $1 AND a."user_id" IS DISTINCT FROM $2
          AND a."kind" = ANY($3::text[])
        ORDER BY a."kind", a."created_at" DESC`,
      [taskId, userId, Object.values(LINES).flat()],
    );
    const entry = await this.trashEntry(taskId);
    return {
      task_id: taskId,
      title: task.title,
      description: task.description,
      priority: task.priority,
      status: task.status,
      due_date: task.due,
      start_date: task.start,
      changes,
      trashed: entry && {
        username: entry.username,
        mine: entry.user_id === userId,
        at: entry.at,
        can_restore: entry.kind === 'task',
      },
    };
  }

  /** A day that was skipped is gone without an entry: nothing to restore. */
  private async trashEntry(taskId: string): Promise<{
    id: string | null;
    kind: string | null;
    user_id: string | null;
    username: string | null;
    at: Date;
  } | null> {
    const rows = await this.dataSource.query(
      `SELECT ti."id", ti."kind", ti."user_id", u."username",
              COALESCE(ti."trashedAt", t."deletedAt" AT TIME ZONE 'UTC') AS "at"
         FROM "task_instance_entity" t
         LEFT JOIN "trash_items" ti ON ti."id" = t."trash_id"
         LEFT JOIN "users" u ON u."user_id" = ti."user_id"
        WHERE t."task_id" = $1 AND t."deletedAt" IS NOT NULL`,
      [taskId],
    );
    return rows[0] ?? null;
  }

  /** One line says what was kept and what wasn't, in place of the change's own. */
  async recordClash(
    taskId: string,
    dto: RecordClashDto,
    userId: string,
  ): Promise<void> {
    const task = await this.access.assertCanUseTask(taskId, userId);
    const side = (who: 'mine' | 'theirs') => ({
      field: dto.field,
      side: who,
      by: who === 'theirs' ? (dto.by ?? null) : null,
      text: dto[who].text ?? null,
      start: dto[who].start ?? null,
      due: dto[who].due ?? null,
    });
    const other = dto.kept === 'mine' ? 'theirs' : 'mine';
    await this.dataSource.transaction(async (m) => {
      if (dto.kept === 'mine')
        await m.query(
          `DELETE FROM "task_activity" WHERE "id" = (
             SELECT "id" FROM "task_activity"
              WHERE "task_id" = $1 AND "user_id" = $2 AND "kind" = ANY($3::text[])
                AND "created_at" > now() - interval '2 minutes'
              ORDER BY "created_at" DESC LIMIT 1)`,
          [taskId, userId, LINES[dto.field]],
        );
      await m.query(
        `INSERT INTO "task_activity" ("task_id", "user_id", "kind", "from", "to", "created_at")
         VALUES ($1, $2, 'clash', $3::jsonb, $4::jsonb, clock_timestamp())`,
        [
          taskId,
          userId,
          JSON.stringify(side(other)),
          JSON.stringify(side(dto.kept)),
        ],
      );
    });
    this.assign.tasksChanged(task.project_id, userId);
  }

  /** Brings back a task someone deleted while I was changing it offline. */
  async restore(taskId: string, userId: string): Promise<void> {
    await this.access.assertCanUseTask(taskId, userId, { withDeleted: true });
    const entry = await this.trashEntry(taskId);
    if (!entry) return; // already back
    if (!entry.id || entry.kind !== 'task' || !entry.user_id)
      throw new ConflictException(S.messages.cantRestore);
    await this.trash.restore(entry.id, entry.user_id);
  }
}
