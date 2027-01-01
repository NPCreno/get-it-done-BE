import { NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { CommentMention } from './models/task-comment.entity';
import { TaskAccessService } from './task-access.service';
import { commentSeen } from './task-comment-sql';
import { CommentPerson } from './task-comment-timeline';

/** What every call knows about the task it is on. */
export interface CommentTarget {
  task_id: string;
  title: string;
  project_id: string | null;
  project_title: string | null;
  owner_id: string | null;
  responsible_id: string;
  template: number | null;
  template_id: string | null;
  occurrence_date: string | null;
  people: CommentPerson[];
}

interface CommentRow {
  id: string;
  user_id: string;
  body: string;
  mentions: CommentMention[];
  shared: boolean;
  deleted_at: Date | null;
  deleted_by: string | null;
}

/** 404 for a task I may not see; the project's people, its owner first. */
export async function commentTarget(
  access: TaskAccessService,
  m: EntityManager,
  taskId: string,
  userId: string,
): Promise<CommentTarget> {
  await access.assertCanUseTask(taskId, userId, { manager: m });
  const [t]: CommentTarget[] = await m.query(
    `SELECT t."task_id", t."title", p."project_id", p."title" AS "project_title",
            p."user_id" AS "owner_id",
            COALESCE(t."assignee_id", t."user_id") AS "responsible_id",
            tpl."id" AS "template", tpl."taskTemplate_id" AS "template_id",
            CASE WHEN tpl."id" IS NULL THEN NULL
                 ELSE to_char(t."occurrenceDate", 'YYYY-MM-DD') END AS "occurrence_date",
            (SELECT COALESCE(json_agg(json_build_object('user_id', u."user_id",
                      'username', u."username", 'role', x."role")
                      ORDER BY x."role" DESC, u."username"), '[]'::json)
               FROM (SELECT p."user_id", 'owner' AS "role" WHERE p."user_id" IS NOT NULL
                     UNION ALL
                     SELECT pm."user_id", 'member' FROM "project_members" pm
                      WHERE pm."project_id" = p."project_id") x
               JOIN "users" u ON u."user_id" = x."user_id" AND u."deletedAt" IS NULL) AS "people"
       FROM "task_instance_entity" t
       LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
       LEFT JOIN "task_template_entity" tpl ON tpl."id" = t."templateId"
      WHERE t."task_id" = $1`,
    [taskId],
  );
  return t;
}

/** A comment I may see, locked, and a task of it I may use. Else 404. */
export async function loadComment(
  access: TaskAccessService,
  m: EntityManager,
  id: string,
  userId: string,
): Promise<{ row: CommentRow; t: CommentTarget }> {
  const [row]: (CommentRow & { on_task: string | null })[] = await m.query(
    `SELECT c."id", c."user_id", c."body", c."mentions", c."shared",
            c."deleted_at", c."deleted_by",
            COALESCE(c."task_id", (SELECT t."task_id" FROM "task_instance_entity" t
              WHERE t."templateId" = c."template_id" AND t."deletedAt" IS NULL
              ORDER BY t."occurrenceDate" DESC NULLS LAST LIMIT 1)) AS "on_task"
       FROM "task_comments" c
      WHERE c."id" = $1 AND ${commentSeen('$2')} FOR UPDATE OF c`,
    [id, userId],
  );
  if (!row?.on_task)
    throw new NotFoundException(API_CONTRACT.comments.messages.notFound);
  return { row, t: await commentTarget(access, m, row.on_task, userId) };
}

/** Only people on the project, whose `@name` really is in the text, not me. */
export function mentionsIn(
  body: string,
  ids: string[] | undefined,
  t: CommentTarget,
  userId: string,
): CommentMention[] {
  const wanted = new Set(ids ?? []);
  const text = body.toLowerCase();
  return t.people
    .filter(
      (p) =>
        wanted.has(p.user_id) &&
        p.user_id !== userId &&
        text.includes(`@${p.username.toLowerCase()}`),
    )
    .map(({ user_id, username }) => ({ user_id, username }));
}
