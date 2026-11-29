import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PROJECT_NOT_FOUND } from 'src/chat/chat-access.service';
import { localPeriods } from 'src/common/local-time';
import { TaskAccessService } from 'src/task/task-access.service';
import { myTasks } from 'src/task/task-scope';
import type { ProjectStatus } from './models/projects.entity';

/** API_CONTRACT.projects.fields.nextTask */
export interface NextTask {
  task_id: string;
  title: string;
  due_date: Date | null;
}

/** API_CONTRACT.projects.fields.overviewRow */
export interface ProjectOverviewRow {
  project_id: string;
  title: string | null;
  description: string | null;
  color: string | null;
  colorLabel: string | null;
  due_date: Date | null;
  createdAt: Date;
  status: ProjectStatus;
  finishedAt: Date | null;
  total: number;
  done: number;
  nextTask: NextTask | null;
  focusMinutes: number;
}

export interface SharedOverviewRow extends ProjectOverviewRow {
  owner_username: string | null;
}

export interface ProjectsOverview {
  projects: ProjectOverviewRow[];
  shared: SharedOverviewRow[];
  counts: {
    active: number;
    finished: number;
    archived: number;
    finishedThisMonth: number;
  };
  week: { tasksDone: number; focusMinutes: number };
}

export interface ProjectSummary extends ProjectOverviewRow {
  role: 'owner' | 'member';
  owner_username: string | null;
  open: number;
  sessions: number;
  lastWorkedAt: Date | null;
  taskSessions: Record<string, number>;
}

interface RawRow {
  project_id: string;
  title: string | null;
  description: string | null;
  color: string | null;
  colorLabel: string | null;
  due_date: Date | null;
  createdAt: Date;
  status: ProjectStatus;
  finishedAt: Date | null;
  owner_id: string;
  owner_username: string | null;
  total: number;
  done: number;
  next_task_id: string | null;
  next_title: string | null;
  next_due_date: Date | null;
  focusMinutes: number;
}

interface RawSummary extends RawRow {
  sessions: number;
  lastWorkedAt: Date | null;
  taskSessions: Record<string, number> | null;
}

/**
 * One row per project, $1 = the viewer. Task counts are everyone's
 * non-deleted tasks (like listWithCounts); the next task is the open one
 * with the earliest due date (no date last), then the oldest; focus minutes
 * are the viewer's own sessions only.
 */
const rowSql = (extraSelect: string, where: string) => `
  SELECT p."project_id", p."title", p."description", p."color", p."colorLabel",
         p."due_date", p."createdAt", p."status", p."finishedAt",
         p."user_id" AS "owner_id", ou."username" AS "owner_username",
         c."total", c."done",
         nt."task_id" AS "next_task_id", nt."title" AS "next_title",
         nt."due_date" AS "next_due_date",
         f."focusMinutes"${extraSelect}
    FROM "project_entity" p
    LEFT JOIN "users" ou ON ou."user_id" = p."user_id"
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS "total",
             (count(*) FILTER (WHERE t."status" = 'Complete'))::int AS "done"
        FROM "task_instance_entity" t
       WHERE t."project_id" = p."project_id" AND t."deletedAt" IS NULL) c
    LEFT JOIN LATERAL (
      SELECT t."task_id", t."title", t."due_date"
        FROM "task_instance_entity" t
       WHERE t."project_id" = p."project_id" AND t."deletedAt" IS NULL
         AND t."status" <> 'Complete'
       ORDER BY t."due_date" ASC NULLS LAST, t."createdAt" ASC, t."task_id" ASC
       LIMIT 1) nt ON true
    CROSS JOIN LATERAL (
      SELECT COALESCE(sum(fs."minutes"), 0)::int AS "focusMinutes"
        FROM "focus_session_entity" fs
       WHERE fs."project_id" = p."project_id" AND fs."user_id" = $1) f
   WHERE p."deletedAt" IS NULL AND ${where}`;

/** Active (newest first), then finished (latest finish first), then archived. */
const ORDER = `
   ORDER BY CASE p."status" WHEN 'active' THEN 0 WHEN 'finished' THEN 1 ELSE 2 END,
            CASE WHEN p."status" = 'finished' THEN p."finishedAt" END DESC NULLS LAST,
            p."createdAt" DESC, p."project_id"`;

function toRow(r: RawRow): ProjectOverviewRow {
  return {
    project_id: r.project_id,
    title: r.title,
    description: r.description,
    color: r.color,
    colorLabel: r.colorLabel,
    due_date: r.due_date,
    createdAt: r.createdAt,
    status: r.status,
    finishedAt: r.finishedAt,
    total: Number(r.total),
    done: Number(r.done),
    nextTask:
      r.next_task_id === null
        ? null
        : {
            task_id: r.next_task_id,
            title: r.next_title ?? '',
            due_date: r.next_due_date,
          },
    focusMinutes: Number(r.focusMinutes),
  };
}

/**
 * R3a: the projects list (overview) and the project page (summary). A fixed
 * number of queries each: overview 2, summary 2 (access + row).
 */
@Injectable()
export class ProjectOverviewService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
  ) {}

  async overview(
    userId: string,
    tz: string,
    now: Date = new Date(),
  ): Promise<ProjectsOverview> {
    const rows: RawRow[] = await this.dataSource.query(
      rowSql(
        '',
        `(p."user_id" = $1 OR EXISTS (
          SELECT 1 FROM "project_members" m
           WHERE m."project_id" = p."project_id" AND m."user_id" = $1))`,
      ) + ORDER,
      [userId],
    );
    const projects: ProjectOverviewRow[] = [];
    const shared: SharedOverviewRow[] = [];
    for (const r of rows) {
      if (r.owner_id === userId) projects.push(toRow(r));
      else shared.push({ ...toRow(r), owner_username: r.owner_username });
    }

    const { weekStart, weekEnd, monthStart, monthEnd } = localPeriods(now, tz);
    // "Your tasks" exactly as the dashboard counts them (myTasks), bound to $1.
    const mine = myTasks('t').replace(/:uid\b/g, '$1');
    const [stats]: {
      tasksDone: number;
      focusMinutes: number;
      finishedThisMonth: number;
    }[] = await this.dataSource.query(
      `SELECT
         (SELECT count(*)::int FROM "task_instance_entity" t
           WHERE ${mine} AND t."deletedAt" IS NULL
             AND t."completedAt" >= $2 AND t."completedAt" < $3) AS "tasksDone",
         (SELECT COALESCE(sum(fs."minutes"), 0)::int FROM "focus_session_entity" fs
           WHERE fs."user_id" = $1
             AND fs."ended_at" >= $2 AND fs."ended_at" < $3) AS "focusMinutes",
         (SELECT count(*)::int FROM "project_entity" p
           WHERE p."user_id" = $1 AND p."deletedAt" IS NULL
             AND p."status" = 'finished'
             AND p."finishedAt" >= $4 AND p."finishedAt" < $5) AS "finishedThisMonth"`,
      [userId, weekStart, weekEnd, monthStart, monthEnd],
    );

    const count = (s: ProjectStatus) =>
      projects.filter((p) => p.status === s).length;
    return {
      projects,
      shared,
      counts: {
        active: count('active'),
        finished: count('finished'),
        archived: count('archived'),
        finishedThisMonth: Number(stats.finishedThisMonth),
      },
      week: {
        tasksDone: Number(stats.tasksDone),
        focusMinutes: Number(stats.focusMinutes),
      },
    };
  }

  /**
   * The owner or a live member; anyone else (and a deleted or missing
   * project) gets the same 404. `tz` is validated for the contract; nothing
   * in the summary is bucketed by day yet.
   */
  async summary(projectId: string, userId: string): Promise<ProjectSummary> {
    const access = await this.access.assertCanUseProject(projectId, userId);
    const rows: RawSummary[] = await this.dataSource.query(
      rowSql(
        `,
         (SELECT count(*)::int FROM "focus_session_entity" fs
           WHERE fs."project_id" = p."project_id" AND fs."user_id" = $1) AS "sessions",
         GREATEST(
           (SELECT max(fs."ended_at") FROM "focus_session_entity" fs
             WHERE fs."project_id" = p."project_id" AND fs."user_id" = $1),
           (SELECT max(t."completedAt") FROM "task_instance_entity" t
             WHERE t."project_id" = p."project_id" AND t."deletedAt" IS NULL)
         ) AS "lastWorkedAt",
         (SELECT json_object_agg(x."task_id", x."n")
            FROM (SELECT fs."task_id", count(*)::int AS "n"
                    FROM "focus_session_entity" fs
                    JOIN "task_instance_entity" t ON t."task_id" = fs."task_id"
                   WHERE fs."user_id" = $1 AND t."project_id" = p."project_id"
                     AND t."deletedAt" IS NULL AND t."status" <> 'Complete'
                   GROUP BY fs."task_id") x) AS "taskSessions"`,
        'p."project_id" = $2',
      ),
      [userId, projectId],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException(PROJECT_NOT_FOUND);
    const row = toRow(r);
    return {
      ...row,
      role: access.isOwner ? 'owner' : 'member',
      owner_username: r.owner_username,
      open: row.total - row.done,
      sessions: Number(r.sessions),
      lastWorkedAt: r.lastWorkedAt,
      taskSessions: r.taskSessions ?? {},
    };
  }
}
