import { bumpUsage, timedJob } from 'src/analytics/usage';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import {
  deleteFileForever,
  purgeFiles,
  restoreFile,
  trashedFilesSql,
} from './trash-files';
import { TASKS_CHANGED, TasksChangedEvent } from 'src/task/task-events';

const T = API_CONTRACT.trash;
const DAY_MS = 86_400_000;
/** At most this many entries per purge pass (the loop takes the rest). */
const PURGE_BATCH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `deletedAt` is a `timestamp` (UTC wall time). */
const NOW_UTC = `(now() AT TIME ZONE 'UTC')`;
const TRASHED_TABLES = [
  'task_instance_entity',
  'task_template_entity',
  'project_entity',
] as const;

/** FEAT-21a: a repeating series came back; its generator fills the dates. */
export const SERIES_RESTORED = 'trash.series.restored';
export interface SeriesRestoredEvent {
  templateId: number;
}

export type TrashKind = (typeof T.kinds)[number];

export interface TrashListItem {
  id: string;
  kind: TrashKind;
  title: string;
  trashedAt: Date;
  purgeAt: Date;
  project_id: string | null;
  project_title: string | null;
  due_date: Date | null;
  count: number | null;
}

export interface TrashRestored {
  id: string;
  kind: TrashKind;
  project_id: string | null;
  task_id: string | null;
  template_id: string | null;
}

interface ItemRow {
  id: string;
  kind: TrashKind;
  task_id: string | null;
  template_id: number | null;
  project_id: string | null;
}

/**
 * FEAT-21a. The trash: a delete moves a task, a repeating series or a project
 * here (the rows get `deletedAt` and this entry's id in `trash_id`), so every
 * read keeps hiding them as before. Restore clears both on exactly the rows of
 * the entry; delete forever and the purge (entries older than trash.days)
 * remove the rows, and the FKs take the entry with them.
 */
@Injectable()
export class TrashService {
  private readonly logger = new Logger(TrashService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: EventEmitter2,
  ) {}

  /** The clock; tests pin it. */
  now(): Date {
    return new Date();
  }

  private cutoff(): string {
    return new Date(this.now().getTime() - T.days * DAY_MS).toISOString();
  }

  private async newItem(
    m: EntityManager,
    userId: string,
    kind: TrashKind,
    ref: { task_id?: string; template_id?: number; project_id?: string },
    title: string | null,
  ): Promise<string> {
    const [row]: { id: string }[] = await m.query(
      `INSERT INTO "trash_items" ("user_id", "kind", "task_id", "template_id", "project_id", "title")
       VALUES ($1, $2, $3, $4, $5, left(COALESCE(NULLIF($6, ''), 'Untitled'), 200))
       RETURNING "id"`,
      [
        userId,
        kind,
        ref.task_id ?? null,
        ref.template_id ?? null,
        ref.project_id ?? null,
        title,
      ],
    );
    return row.id;
  }

  /** One task, inside the caller's transaction. Returns the entry id. */
  async trashTask(
    m: EntityManager,
    task: { task_id: string; title: string | null },
    userId: string,
  ): Promise<string> {
    const id = await this.newItem(
      m,
      userId,
      'task',
      { task_id: task.task_id },
      task.title,
    );
    await m.query(
      `UPDATE "task_instance_entity" SET "deletedAt" = ${NOW_UTC}, "trash_id" = $2
        WHERE "task_id" = $1 AND "deletedAt" IS NULL`,
      [task.task_id, id],
    );
    return id;
  }

  /**
   * A project with its live templates and tasks (rows already in the trash
   * keep their own entry). Inside the caller's transaction.
   */
  async trashProject(
    m: EntityManager,
    project: { project_id: string; title: string | null },
    userId: string,
  ): Promise<string> {
    const id = await this.newItem(
      m,
      userId,
      'project',
      { project_id: project.project_id },
      project.title,
    );
    for (const table of TRASHED_TABLES)
      await m.query(
        `UPDATE "${table}" SET "deletedAt" = ${NOW_UTC}, "trash_id" = $2
          WHERE "project_id" = $1 AND "deletedAt" IS NULL`,
        [project.project_id, id],
      );
    return id;
  }

  /**
   * A template and the given copies (uuid ids, deleted with it). `detachIds`
   * (its done copies that stay) become standalone but keep this entry's id,
   * so a restore re-attaches them and the generator doesn't remake their
   * dates. Caller's transaction.
   */
  async trashSeries(
    m: EntityManager,
    template: { id: number; title: string | null },
    deleteIds: string[],
    detachIds: string[],
    userId: string,
  ): Promise<string> {
    const id = await this.newItem(
      m,
      userId,
      'series',
      { template_id: template.id },
      template.title,
    );
    await m.query(
      `UPDATE "task_template_entity" SET "deletedAt" = ${NOW_UTC}, "trash_id" = $2
        WHERE "id" = $1 AND "deletedAt" IS NULL`,
      [template.id, id],
    );
    if (deleteIds.length > 0)
      await m.query(
        `UPDATE "task_instance_entity" SET "deletedAt" = ${NOW_UTC}, "trash_id" = $2
          WHERE "id" = ANY($1::uuid[]) AND "deletedAt" IS NULL`,
        [deleteIds, id],
      );
    if (detachIds.length > 0)
      await m.query(
        `UPDATE "task_instance_entity" SET "templateId" = NULL, "trash_id" = $2
          WHERE "id" = ANY($1::uuid[])`,
        [detachIds, id],
      );
    return id;
  }

  /** The caller's trash, newest first; entries past the purge age are left out. */
  async list(userId: string): Promise<TrashListItem[]> {
    const rows: TrashListItem[] = await this.dataSource.query(
      `SELECT ti."id", ti."kind", ti."title", ti."trashedAt",
              ti."trashedAt" + make_interval(days => $3) AS "purgeAt",
              COALESCE(ti."project_id", t."project_id", tpl."project_id") AS "project_id",
              CASE WHEN ti."kind" = 'project' THEN NULL ELSE p."title" END AS "project_title",
              t."due_date",
              CASE WHEN ti."kind" = 'task' THEN NULL ELSE (
                SELECT count(*)::int FROM "task_instance_entity" x
                 WHERE x."trash_id" = ti."id" AND x."deletedAt" IS NOT NULL) END AS "count"
         FROM "trash_items" ti
         LEFT JOIN "task_instance_entity" t ON t."task_id" = ti."task_id"
         LEFT JOIN "task_template_entity" tpl ON tpl."id" = ti."template_id"
         LEFT JOIN "project_entity" p
           ON p."project_id" = COALESCE(ti."project_id", t."project_id", tpl."project_id")
        WHERE ti."user_id" = $1 AND ti."trashedAt" > $2::timestamptz
        UNION ALL ${trashedFilesSql}
        ORDER BY "trashedAt" DESC, "id"
        LIMIT ${T.listMax}`,
      [userId, this.cutoff(), T.days],
    );
    return rows;
  }

  private async lockItem(
    m: EntityManager,
    id: string,
    userId: string,
    liveOnly: boolean,
  ): Promise<ItemRow> {
    if (!UUID.test(id)) throw new NotFoundException(T.messages.notFound);
    const [row]: ItemRow[] = await m.query(
      `SELECT "id", "kind", "task_id", "template_id", "project_id"
         FROM "trash_items"
        WHERE "id" = $1 AND "user_id" = $2
          ${liveOnly ? `AND "trashedAt" > $3::timestamptz` : ''}
        FOR UPDATE`,
      liveOnly ? [id, userId, this.cutoff()] : [id, userId],
    );
    if (!row) throw new NotFoundException(T.messages.notFound);
    return row;
  }

  /**
   * The project a task or series lives in must be live and still the
   * caller's (owner, or a member). A project in the trash is 409; one the
   * caller lost access to is the same 404 as a missing entry.
   */
  private async assertProjectOk(
    m: EntityManager,
    projectId: string | null,
    userId: string,
  ): Promise<void> {
    if (!projectId) return;
    const [p]: { deleted: boolean; ok: boolean }[] = await m.query(
      `SELECT p."deletedAt" IS NOT NULL AS "deleted",
              (p."user_id" = $2 OR EXISTS (
                SELECT 1 FROM "project_members" pm
                 WHERE pm."project_id" = p."project_id" AND pm."user_id" = $2)) AS "ok"
         FROM "project_entity" p WHERE p."project_id" = $1`,
      [projectId, userId],
    );
    if (!p || !p.ok) throw new NotFoundException(T.messages.notFound);
    if (p.deleted) throw new ConflictException(T.messages.parentInTrash);
  }

  async restore(id: string, userId: string): Promise<TrashRestored> {
    let seriesTemplate: number | null = null;
    const out = await this.dataSource.transaction(async (m) => {
      const file = UUID.test(id)
        ? await restoreFile(m, id, userId, this.cutoff(), (p) =>
            this.assertProjectOk(m, p, userId),
          )
        : null;
      if (file)
        return { id, kind: 'file' as const, template_id: null, ...file };
      const item = await this.lockItem(m, id, userId, true);
      let projectId = item.project_id;
      let templateId: string | null = null;
      if (item.kind === 'task') {
        const [t]: {
          project_id: string | null;
          /** 'trash': the series is there too; 'stopped': it repeats no more. */
          series_gone: 'trash' | 'stopped' | null;
        }[] = await m.query(
          `SELECT t."project_id",
                  CASE WHEN tpl."deletedAt" IS NULL THEN NULL
                       WHEN tpl."trash_id" IS NULL THEN 'stopped'
                       ELSE 'trash' END AS "series_gone"
             FROM "task_instance_entity" t
             LEFT JOIN "task_template_entity" tpl ON tpl."id" = t."templateId"
            WHERE t."task_id" = $1`,
          [item.task_id],
        );
        if (!t) throw new NotFoundException(T.messages.notFound);
        projectId = t.project_id;
        await this.assertProjectOk(m, projectId, userId);
        if (t.series_gone === 'trash')
          throw new ConflictException(T.messages.seriesInTrash);
        // The task stopped repeating meanwhile: this day comes back by itself.
        if (t.series_gone === 'stopped')
          await m.query(
            `UPDATE "task_instance_entity"
                SET "templateId" = NULL, "occurrenceDate" = NULL
              WHERE "task_id" = $1`,
            [item.task_id],
          );
      } else if (item.kind === 'series') {
        const [tpl]: { project_id: string | null; taskTemplate_id: string }[] =
          await m.query(
            `SELECT "project_id", "taskTemplate_id" FROM "task_template_entity"
              WHERE "id" = $1`,
            [item.template_id],
          );
        if (!tpl) throw new NotFoundException(T.messages.notFound);
        projectId = tpl.project_id;
        templateId = tpl.taskTemplate_id;
        await this.assertProjectOk(m, projectId, userId);
        seriesTemplate = item.template_id;
      }
      if (item.kind === 'series')
        // Done copies that stayed as standalone rows rejoin the series.
        await m.query(
          `UPDATE "task_instance_entity" SET "templateId" = $2
            WHERE "trash_id" = $1 AND "deletedAt" IS NULL AND "templateId" IS NULL`,
          [item.id, item.template_id],
        );
      for (const table of TRASHED_TABLES)
        await m.query(
          `UPDATE "${table}" SET "deletedAt" = NULL, "trash_id" = NULL
            WHERE "trash_id" = $1`,
          [item.id],
        );
      await m.query(`DELETE FROM "trash_items" WHERE "id" = $1`, [item.id]);
      return {
        id: item.id,
        kind: item.kind,
        project_id: projectId,
        task_id: item.task_id,
        template_id: templateId,
      };
    });
    this.changed(out.project_id, userId);
    if (seriesTemplate !== null)
      this.events.emit(SERIES_RESTORED, {
        templateId: seriesTemplate,
      } satisfies SeriesRestoredEvent);
    return out;
  }

  /** Delete forever (any age). */
  async deleteForever(id: string, userId: string): Promise<{ id: string }> {
    const projectId = await this.dataSource.transaction(async (m) => {
      if (UUID.test(id) && (await deleteFileForever(m, id, userId)))
        return null;
      const item = await this.lockItem(m, id, userId, false);
      const p = await this.projectOf(m, item);
      await this.removeRows(m, item);
      return p;
    });
    this.changed(projectId, userId);
    return { id };
  }

  private async projectOf(
    m: EntityManager,
    item: ItemRow,
  ): Promise<string | null> {
    if (item.kind === 'project') return null; // gone: nobody to tell
    const [r]: { project_id: string | null }[] = await m.query(
      item.kind === 'task'
        ? `SELECT "project_id" FROM "task_instance_entity" WHERE "task_id" = $1`
        : `SELECT "project_id" FROM "task_template_entity" WHERE "id" = $1`,
      [item.kind === 'task' ? item.task_id : item.template_id],
    );
    return r?.project_id ?? null;
  }

  /** Hard-deletes the entry's rows; the FKs remove the entry (and sub-tasks). */
  private async removeRows(m: EntityManager, item: ItemRow): Promise<void> {
    if (item.kind === 'task') {
      await m.query(`DELETE FROM "task_instance_entity" WHERE "task_id" = $1`, [
        item.task_id,
      ]);
    } else if (item.kind === 'series') {
      // Its deleted copies (this entry's and skipped days); the done copies
      // that stayed are plain tasks from now on.
      await m.query(
        `UPDATE "task_instance_entity" SET "trash_id" = NULL
          WHERE "trash_id" = $1 AND "deletedAt" IS NULL`,
        [item.id],
      );
      await m.query(
        `DELETE FROM "task_instance_entity"
          WHERE "templateId" = $1 AND "deletedAt" IS NOT NULL`,
        [item.template_id],
      );
      await m.query(`DELETE FROM "task_template_entity" WHERE "id" = $1`, [
        item.template_id,
      ]);
    } else {
      await m.query(`DELETE FROM "project_entity" WHERE "project_id" = $1`, [
        item.project_id,
      ]);
    }
    // Normally gone through the FK already.
    await m.query(`DELETE FROM "trash_items" WHERE "id" = $1`, [item.id]);
  }

  @Cron(CronExpression.EVERY_HOUR)
  async hourly(): Promise<void> {
    try {
      await this.purge();
    } catch (error: any) {
      this.logger.error(`trash purge failed: ${error?.message}`);
    }
  }

  /**
   * Removes every entry older than trash.days for good. Hourly while the
   * instance is awake, and the FE's daily cron calls it through the internal
   * route. Returns how many entries went.
   */
  /** ANL-01: each run is recorded in job_runs (analytics Health). */
  purge(): Promise<number> {
    return timedJob('trash_purge', () => this.purgeOnce());
  }

  private async purgeOnce(): Promise<number> {
    const cutoff = this.cutoff();
    let total = 0;
    for (;;) {
      const batch: ItemRow[] = await this.dataSource.query(
        `SELECT "id", "kind", "task_id", "template_id", "project_id"
           FROM "trash_items" WHERE "trashedAt" < $1::timestamptz
          ORDER BY "trashedAt", "id" LIMIT ${PURGE_BATCH}`,
        [cutoff],
      );
      for (const item of batch) {
        const removed = await this.dataSource.transaction(async (m) => {
          const [still]: unknown[] = await m.query(
            `SELECT 1 FROM "trash_items" WHERE "id" = $1 FOR UPDATE`,
            [item.id],
          );
          if (still) await this.removeRows(m, item);
          return Boolean(still);
        });
        if (removed) total++;
      }
      if (batch.length < PURGE_BATCH) break;
    }
    total += await purgeFiles(this.dataSource.manager, cutoff, this.now());
    if (total > 0) this.logger.log(`purged ${total} trash item(s)`);
    // ANL-01: health counters (runs and items, no ids).
    bumpUsage('trash_purge_run');
    bumpUsage('trash_purged', total);
    return total;
  }

  private changed(projectId: string | null, actorId: string): void {
    if (!projectId) return;
    this.events.emit(TASKS_CHANGED, {
      projectId,
      actorId,
    } satisfies TasksChangedEvent);
  }
}
