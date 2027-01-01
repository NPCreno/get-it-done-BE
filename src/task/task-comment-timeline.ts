import { EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { commentOn, commentSeen } from './task-comment-sql';
import { accessibleProject } from './task-scope';

export interface CommentPerson {
  user_id: string;
  username: string;
  role: 'owner' | 'member';
}

/** API_CONTRACT.comments.fields.activity; what `from` and `to` are is there. */
export interface TimelineActivity {
  id: string;
  kind: string;
  user_id: string | null;
  username: string | null;
  from: unknown;
  to: unknown;
  created_at: Date;
}

/**
 * The task's history, oldest first: when it was made, the newest changes, and
 * where a comment was taken away (one that mentioned someone, or that the
 * project's owner removed). A project I can't open comes without its name.
 */
export async function readActivity(
  m: EntityManager,
  taskId: string,
  userId: string,
): Promise<TimelineActivity[]> {
  const rows: TimelineActivity[] = await m.query(
    `SELECT a."id", a."kind", a."user_id", u."username", a."from", a."to", a."created_at"
       FROM (
         (SELECT x."id"::text AS "id", x."kind", x."user_id",
                 ${seen('from')} AS "from", ${seen('to')} AS "to", x."created_at"
            FROM "task_instance_entity" t
            JOIN "task_activity" x
              ON x."task_id" = t."task_id" OR x."template_id" = t."templateId"
           WHERE t."task_id" = $1
           ORDER BY x."created_at" DESC, x."id" DESC LIMIT $3)
         UNION ALL
         SELECT c."id"::text,
                CASE WHEN c."deleted_by" = c."user_id" THEN 'commentDeleted'
                     ELSE 'commentRemoved' END,
                c."deleted_by", NULL, NULL, c."created_at"
           FROM "task_instance_entity" t
           JOIN "task_comments" c ON ${commentOn('t')} AND ${commentSeen('$2')}
          WHERE t."task_id" = $1 AND c."deleted_at" IS NOT NULL
            AND (c."deleted_by" <> c."user_id" OR jsonb_array_length(c."mentions") > 0)
         UNION ALL
         SELECT 'created', 'created', COALESCE(tpl."user_id", t."user_id"), NULL, NULL,
                COALESCE(tpl."createdAt", t."createdAt") AT TIME ZONE 'UTC'
           FROM "task_instance_entity" t
           LEFT JOIN "task_template_entity" tpl ON tpl."id" = t."templateId"
          WHERE t."task_id" = $1) a
       LEFT JOIN "users" u ON u."user_id" = a."user_id"
      ORDER BY a."kind" = 'created' DESC, a."created_at", a."id"`,
    [taskId, userId, API_CONTRACT.comments.activityMax],
  );
  return rows;
}

/** `from` or `to`, without the title of a project the viewer can't open. */
function seen(side: 'from' | 'to'): string {
  const id = `(x."${side}" ->> 'project_id')`;
  return `CASE WHEN x."kind" = 'project' AND x."${side}" IS NOT NULL
      AND NOT ${accessibleProject(id, '$2')}
    THEN jsonb_build_object('project_id', NULL, 'title', NULL) ELSE x."${side}" END`;
}
