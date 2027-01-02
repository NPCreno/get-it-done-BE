import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { localDate } from 'src/common/local-time';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { firstLoop, LinkPair, reach } from './task-link-graph';
import { accessibleProject } from './task-scope';
import { TaskSeriesService } from './task-series.service';
import { zoneFor } from './user-zone';

const L = API_CONTRACT.links;

/** API_CONTRACT.links.fields.link */
export interface TaskLink extends LinkPair {
  id: string;
}

/** API_CONTRACT.links.fields.choice */
export interface LinkChoice {
  task_id: string;
  title: string;
  project_id: string | null;
  project_title: string | null;
  due_date: Date | null;
  assignee_username: string | null;
  /** It can't come before (or after) the asked tasks: a circle. */
  loop_before: boolean;
  loop_after: boolean;
}

interface LinkRow extends TaskLink {
  before_project: string | null;
  after_project: string | null;
}

/**
 * FEAT-32: what comes after what. Whoever may use both tasks may link them;
 * whoever may use one of them may take the link away. Links never make a
 * circle, and never stop anyone: a waiting task can still be done.
 */
@Injectable()
export class TaskLinkService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
  ) {}

  /** All of them or none. Answers the new ones only (what an Undo takes back). */
  async add(userId: string, links: LinkPair[]): Promise<TaskLink[]> {
    const { added, projects } = await this.dataSource.transaction(async (m) => {
      await this.lock(m);
      const tasks = new Map<
        string,
        { title: string; project: string | null }
      >();
      for (const id of new Set(links.flatMap((l) => [l.before, l.after]))) {
        const t = await this.access.assertCanUseTask(id, userId, {
          manager: m,
        });
        tasks.set(id, { title: t.title, project: t.project_id });
      }
      await this.assertNoLoop(m, links, (id) => tasks.get(id)?.title ?? '');
      const added: TaskLink[] = [];
      for (const { before, after } of links) {
        const rows: { id: string }[] = await m.query(
          `INSERT INTO "task_links" ("before_id", "after_id", "created_by", "created_at")
             VALUES ($1, $2, $3, clock_timestamp())
             ON CONFLICT ("before_id", "after_id") DO UPDATE
               SET "removed_at" = NULL, "created_by" = $3, "created_at" = clock_timestamp()
               WHERE "task_links"."removed_at" IS NOT NULL
             RETURNING "id"`,
          [before, after, userId],
        );
        if (rows.length) added.push({ id: rows[0].id, before, after });
      }
      await this.assertRoom(m, [...tasks.keys()]);
      return { added, projects: [...tasks.values()].map((t) => t.project) };
    });
    if (added.length) this.changed(projects, userId);
    return added;
  }

  /** Ones that are gone already are left out. */
  async remove(userId: string, ids: string[]): Promise<string[]> {
    const rows = await this.dataSource.transaction(async (m) => {
      const rows = await this.load(m, ids, userId, false);
      await m.query(
        `UPDATE "task_links" SET "removed_at" = now() WHERE "id" = ANY($1)`,
        [rows.map((r) => r.id)],
      );
      // Nobody can bring these back any more.
      await m.query(
        `DELETE FROM "task_links" WHERE "removed_at" < now() - interval '1 day'`,
      );
      return rows;
    });
    this.changed(projectsOf(rows), userId);
    return rows.map((r) => r.id);
  }

  /** Undo of a remove, also of a link to a task I may not open. */
  async restore(userId: string, ids: string[]): Promise<string[]> {
    const rows = await this.dataSource.transaction(async (m) => {
      await this.lock(m);
      const rows = await this.load(m, ids, userId, true);
      if (!rows.length) throw new NotFoundException(L.messages.undoGone);
      await this.assertNoLoop(m, rows, () => '');
      await m.query(
        `UPDATE "task_links" SET "removed_at" = NULL WHERE "id" = ANY($1)`,
        [rows.map((r) => r.id)],
      );
      return rows;
    });
    this.changed(projectsOf(rows), userId);
    return rows.map((r) => r.id);
  }

  /**
   * What the picker offers: unfinished tasks I may use, by title, or (nothing
   * typed) the ones of the same project. A repeating task is its next copy.
   */
  async choices(
    userId: string,
    tasks: string[],
    q: string,
  ): Promise<LinkChoice[]> {
    const m = this.dataSource.manager;
    const projects: (string | null)[] = [];
    for (const id of tasks)
      projects.push(
        (await this.access.assertCanUseTask(id, userId)).project_id,
      );
    const today = localDate(new Date(), await zoneFor(m, userId));
    const text = q.trim();
    const rows: Omit<LinkChoice, 'loop_before' | 'loop_after'>[] =
      await m.query(
        `SELECT t."task_id", t."title", t."project_id", p."title" AS "project_title",
                t."due_date", a."username" AS "assignee_username"
           FROM "task_instance_entity" t
           LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
           LEFT JOIN "users" a ON a."user_id" = t."assignee_id"
          WHERE t."deletedAt" IS NULL AND t."status" <> 'Complete'
            AND NOT (t."task_id" = ANY($2))
            AND (t."project_id" IS NULL OR p."deletedAt" IS NULL)
            AND ((t."project_id" IS NULL AND t."user_id" = $1)
                 OR ${accessibleProject('t."project_id"', '$1')})
            AND (NOT ${TaskSeriesService.liveCopy('t')} OR t."task_id" = (
              SELECT n."task_id" FROM "task_instance_entity" n
               WHERE n."templateId" = t."templateId" AND n."deletedAt" IS NULL
                 AND n."status" <> 'Complete' AND n."occurrenceDate" >= $3::date
               ORDER BY n."occurrenceDate" LIMIT 1))
            AND CASE WHEN $4 = '' THEN t."project_id" IS NOT DISTINCT FROM $5
                     ELSE t."title" ILIKE '%' || $6 || '%' END
          ORDER BY t."project_id" IS NOT DISTINCT FROM $5 DESC,
                   t."title" ILIKE $6 || '%' DESC,
                   t."position" NULLS FIRST, t."createdAt" DESC, t."task_id"
          LIMIT ${L.choicesMax}`,
        [
          userId,
          tasks,
          today,
          text,
          projects[0],
          text.replace(/[\\%_]/g, (c) => `\\${c}`),
        ],
      );
    const edges = await this.edgesAround(m, tasks);
    const later = reach(edges, tasks, 'after');
    const earlier = reach(edges, tasks, 'before');
    return rows.map((r) => ({
      ...r,
      loop_before: later.has(r.task_id),
      loop_after: earlier.has(r.task_id),
    }));
  }

  // -------------------------------------------------------------- helpers

  /** Two at once could each be fine and make a circle together. */
  private lock(m: EntityManager): Promise<unknown> {
    return m.query(`SELECT pg_advisory_xact_lock(hashtext('task_links'))`);
  }

  /** Every link of the chains these tasks are in. */
  private async edgesAround(
    m: EntityManager,
    ids: string[],
  ): Promise<LinkPair[]> {
    return m.query(
      `WITH RECURSIVE chain("id") AS (
         SELECT unnest($1::varchar[])
         UNION
         SELECT CASE WHEN l."before_id" = c."id" THEN l."after_id" ELSE l."before_id" END
           FROM chain c JOIN "task_links" l
             ON (l."before_id" = c."id" OR l."after_id" = c."id")
            AND l."removed_at" IS NULL)
       SELECT l."before_id" AS "before", l."after_id" AS "after"
         FROM "task_links" l JOIN chain c ON c."id" = l."before_id"
        WHERE l."removed_at" IS NULL`,
      [ids],
    );
  }

  private async assertNoLoop(
    m: EntityManager,
    links: LinkPair[],
    titleOf: (id: string) => string,
  ): Promise<void> {
    if (links.some((l) => l.before === l.after))
      throw new BadRequestException(L.messages.self);
    const edges = await this.edgesAround(
      m,
      links.flatMap((l) => [l.before, l.after]),
    );
    const loop = firstLoop(edges, links);
    if (!loop) return;
    const [first, then] = [titleOf(loop.before), titleOf(loop.after)];
    throw new ConflictException(
      first && then
        ? `${L.messages.circle} ${first} already comes after ${then}. ${L.messages.nothingChanged}`
        : `${L.messages.circle} ${L.messages.nothingChanged}`,
    );
  }

  private async assertRoom(m: EntityManager, ids: string[]): Promise<void> {
    const [full]: unknown[] = await m.query(
      `SELECT 1 FROM unnest($1::varchar[]) AS t("id")
        WHERE (SELECT count(*) FROM "task_links" l WHERE l."removed_at" IS NULL
                 AND (l."before_id" = t."id" OR l."after_id" = t."id")) > ${L.perTask}
        LIMIT 1`,
      [ids],
    );
    if (full) throw new BadRequestException(L.messages.full);
  }

  /** The ones I may change: I may use the task on either side. */
  private async load(
    m: EntityManager,
    ids: string[],
    userId: string,
    removed: boolean,
  ): Promise<LinkRow[]> {
    const mine = (t: string) =>
      `(${t}."deletedAt" IS NULL AND ((${t}."project_id" IS NULL AND ${t}."user_id" = $2)
        OR ${accessibleProject(`${t}."project_id"`, '$2')}))`;
    return m.query(
      `SELECT l."id", l."before_id" AS "before", l."after_id" AS "after",
              b."project_id" AS "before_project", a."project_id" AS "after_project"
         FROM "task_links" l
         JOIN "task_instance_entity" b ON b."task_id" = l."before_id"
         JOIN "task_instance_entity" a ON a."task_id" = l."after_id"
        WHERE l."id" = ANY($1) AND (${mine('b')} OR ${mine('a')})
          AND ${
            removed
              ? `l."removed_at" > now() - interval '${L.undoMinutes} minutes'`
              : `l."removed_at" IS NULL`
          }
        ORDER BY l."created_at", l."id" FOR UPDATE OF l`,
      [ids, userId],
    );
  }

  private changed(projects: (string | null)[], actorId: string): void {
    for (const p of new Set(projects)) this.assign.tasksChanged(p, actorId);
  }
}

const projectsOf = (rows: LinkRow[]) =>
  rows.flatMap((r) => [r.before_project, r.after_project]);
