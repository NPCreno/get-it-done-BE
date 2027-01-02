import { EntityManager } from 'typeorm';
import {
  CommentSummary,
  FileSummary,
  LinkSummary,
  TaskViewerFields,
} from './interfaces/taskInstanceResponse';
import { commentSummarySql } from './task-comment-sql';
import { fileSummarySql } from './task-file-sql';
import { linkSummarySql } from './task-link-sql';
import { starredAtSql, tagIdsSql } from './task-scope';

/**
 * Who created, who is assigned, who owns the project, and the viewer's own
 * star and tags (one query per list).
 */
export interface TaskMeta {
  task_id: string;
  creator_id: string;
  creator_username: string | null;
  assignee_id: string | null;
  assignee_username: string | null;
  owner_id: string | null;
  owner_username: string | null;
  starred_at: Date | null;
  tags: string[];
  comments: CommentSummary | null;
  files: FileSummary | null;
  links: LinkSummary | null;
}

export async function taskMeta(
  m: EntityManager,
  taskIds: string[],
  viewerId: string,
): Promise<Map<string, TaskMeta>> {
  if (taskIds.length === 0) return new Map();
  const rows: TaskMeta[] = await m.query(
    `SELECT t."task_id", t."user_id" AS "creator_id",
            cu."username" AS "creator_username",
            t."assignee_id", au."username" AS "assignee_username",
            p."user_id" AS "owner_id", ou."username" AS "owner_username",
            ${starredAtSql('t', '$2')} AS "starred_at",
            ${tagIdsSql('t', '$2')} AS "tags",
            ${commentSummarySql('t', '$2')} AS "comments",
            ${fileSummarySql('t', '$2')} AS "files",
            ${linkSummarySql('t', '$2')} AS "links"
       FROM "task_instance_entity" t
       LEFT JOIN "users" cu ON cu."user_id" = t."user_id"
       LEFT JOIN "users" au ON au."user_id" = t."assignee_id"
       LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
       LEFT JOIN "users" ou ON ou."user_id" = p."user_id"
      WHERE t."task_id" = ANY($1)`,
    [taskIds, viewerId],
  );
  return new Map(rows.map((r) => [r.task_id, r]));
}

/** FEAT-09a fields; can_delete = the viewer owns the project or created the task. */
export function viewerFields(
  m: TaskMeta | undefined,
  viewerId: string,
): TaskViewerFields {
  return {
    user_id: m?.creator_id ?? '',
    creator_username: m?.creator_username ?? null,
    assignee_id: m?.assignee_id ?? null,
    assignee_username: m?.assignee_username ?? null,
    can_delete: !!m && (m.creator_id === viewerId || m.owner_id === viewerId),
    starred: !!m?.starred_at,
    starredAt: m?.starred_at ?? null,
    tags: m?.tags ?? [],
    comments: m?.comments ?? null,
    files: m?.files ?? null,
    links: m?.links ?? null,
  };
}
