import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { accessibleTo } from 'src/task/task-scope';
import { likeEscape, SearchQuery } from './search-query';

/** API_CONTRACT.search.fields.task */
export interface SearchTask {
  task_id: string;
  title: string;
  status: 'Pending' | 'Complete' | 'Overdue';
  priority: 'Low' | 'Medium' | 'High' | null;
  due_date: Date | null;
  project_id: string | null;
  project_title: string | null;
  project_color: string | null;
  /** The repeating series' public id (`taskTemplate_id`), null for a one-off. */
  template_id: string | null;
}

/** API_CONTRACT.search.fields.project */
export interface SearchProject {
  project_id: string;
  title: string;
  color: string | null;
  status: string;
  /** The viewer is a member, not the owner. */
  shared: boolean;
}

/** API_CONTRACT.search.fields.result */
export interface SearchResult {
  query: string;
  tasks: SearchTask[];
  projects: SearchProject[];
}

/*
 * Parameters shared by both queries: $1 viewer, $2 the whole query lower-cased,
 * $3 "starts with" pattern, $4 "contains" pattern, $5 limit, $6.. one
 * "contains" pattern per word.
 */
const RANK = (title: string) => `CASE
      WHEN lower(${title}) = $2 THEN 0
      WHEN ${title} ILIKE $3 THEN 1
      WHEN ${title} ILIKE $4 THEN 2
      ELSE 3 END`;

const wordsMatch = (title: string, description: string, count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      `(COALESCE(${title}, '') || ' ' || COALESCE(${description}, '')) ILIKE $${i + 6}`,
  ).join(' AND ');

/** FEAT-09a access, written for raw SQL with the viewer as $1. */
const TASK_ACCESS = accessibleTo('t').replace(/:uid\b/g, '$1');

/**
 * FEAT-20a global search: the viewer's tasks and projects whose title or
 * description holds every word. Two queries, both bounded by `limit`.
 */
@Injectable()
export class SearchService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async search(userId: string, q: SearchQuery): Promise<SearchResult> {
    if (!q.words.length) return { query: q.text, tasks: [], projects: [] };
    const whole = likeEscape(q.text.toLowerCase());
    const params: unknown[] = [
      userId,
      q.text.toLowerCase(),
      `${whole}%`,
      `%${whole}%`,
      q.limit,
      ...q.words.map((w) => `%${likeEscape(w)}%`),
    ];
    const [tasks, projects] = await Promise.all([
      this.tasks(params, q.words.length),
      this.projects(params, q.words.length),
    ]);
    return { query: q.text, tasks, projects };
  }

  /**
   * Live tasks the viewer may see, in a live project or none. A repeating
   * series counts once: its earliest open occurrence, else its latest.
   */
  private async tasks(params: unknown[], words: number): Promise<SearchTask[]> {
    const rows: (SearchTask & { rank: number })[] = await this.dataSource.query(
      `WITH hits AS (
        SELECT t."task_id", t."title", t."status"::text AS "status",
               t."priority"::text AS "priority", t."due_date", t."project_id",
               p."title" AS "project_title", p."color" AS "project_color",
               tpl."taskTemplate_id" AS "template_id",
               ${RANK('t."title"')} AS "rank",
               ROW_NUMBER() OVER (
                 PARTITION BY COALESCE(t."templateId"::text, t."task_id")
                 ORDER BY (t."status" = 'Complete'),
                   CASE WHEN t."status" <> 'Complete' THEN t."due_date" END ASC NULLS LAST,
                   t."due_date" DESC NULLS LAST, t."task_id"
               ) AS "rn"
          FROM "task_instance_entity" t
          LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
          LEFT JOIN "task_template_entity" tpl ON tpl."id" = t."templateId"
         WHERE t."deletedAt" IS NULL
           AND (t."project_id" IS NULL OR p."deletedAt" IS NULL)
           AND ${TASK_ACCESS}
           AND ${wordsMatch('t."title"', 't."description"', words)}
      )
      SELECT "task_id", "title", "status", "priority", "due_date", "project_id",
             "project_title", "project_color", "template_id", "rank"
        FROM hits
       WHERE "rn" = 1
       ORDER BY "rank", ("status" = 'Complete'), "due_date" ASC NULLS LAST,
                lower("title"), "task_id"
       LIMIT $5`,
      params,
    );
    return rows.map((r) => ({
      task_id: r.task_id,
      title: r.title,
      status: r.status,
      priority: r.priority ?? null,
      due_date: r.due_date ?? null,
      project_id: r.project_id ?? null,
      project_title: r.project_title ?? null,
      project_color: r.project_color ?? null,
      template_id: r.template_id ?? null,
    }));
  }

  /** Live projects the viewer owns or is a member of, any status. */
  private async projects(
    params: unknown[],
    words: number,
  ): Promise<SearchProject[]> {
    const rows: (SearchProject & { rank: number })[] =
      await this.dataSource.query(
        `SELECT p."project_id", p."title", p."color", p."status",
                (p."user_id" <> $1) AS "shared", ${RANK('p."title"')} AS "rank"
           FROM "project_entity" p
          WHERE p."deletedAt" IS NULL
            AND (p."user_id" = $1 OR EXISTS (
              SELECT 1 FROM "project_members" m
               WHERE m."project_id" = p."project_id" AND m."user_id" = $1))
            AND ${wordsMatch('p."title"', 'p."description"', words)}
          ORDER BY "rank", (p."status" <> 'active'), lower(p."title"), p."project_id"
          LIMIT $5`,
        params,
      );
    return rows.map((r) => ({
      project_id: r.project_id,
      title: r.title ?? '',
      color: r.color ?? null,
      status: r.status,
      shared: r.shared === true,
    }));
  }
}
