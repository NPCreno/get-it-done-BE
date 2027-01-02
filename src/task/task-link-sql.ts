import { accessibleProject } from './task-scope';

/**
 * FEAT-32: what a task's row says about its links. `viewer` is a bound
 * parameter (`$2`). A linked task the viewer may not open is only "a task in
 * another project": no id, title, project or person. In the trash it blocks
 * nothing and is shown as such (to those who may open it); a repeating day
 * that was skipped is gone.
 */

/** The viewer may open task `x`. */
const seen = (viewer: string) =>
  `((x."project_id" IS NULL AND x."user_id" = ${viewer}) OR ${accessibleProject('x."project_id"', viewer)})`;

/** Links whose `mine` side is task `t`, with the task on the other side. */
function side(
  t: string,
  viewer: string,
  mine: 'before_id' | 'after_id',
): string {
  const other = mine === 'before_id' ? 'after_id' : 'before_id';
  return `(SELECT COALESCE(json_agg(json_build_object(
        'id', l."id",
        'task_id', CASE WHEN s."ok" THEN x."task_id" END,
        'title', CASE WHEN s."ok" THEN x."title" END,
        'due_date', CASE WHEN s."ok" THEN to_char(x."due_date", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
        'project_id', CASE WHEN s."ok" THEN x."project_id" END,
        'project_title', CASE WHEN s."ok" THEN xp."title" END,
        'done', x."status" = 'Complete',
        'trashed', x."deletedAt" IS NOT NULL)
      ORDER BY x."deletedAt" IS NOT NULL, x."status" = 'Complete',
               x."completedAt" DESC NULLS LAST, l."created_at", l."id"), '[]'::json)
    FROM "task_links" l
    JOIN "task_instance_entity" x ON x."task_id" = l."${other}"
    LEFT JOIN "project_entity" xp ON xp."project_id" = x."project_id"
    CROSS JOIN LATERAL (SELECT ${seen(viewer)} AS "ok") s
   WHERE l."${mine}" = "${t}"."task_id" AND l."removed_at" IS NULL
     AND (x."deletedAt" IS NULL OR (x."trash_id" IS NOT NULL AND s."ok")))`;
}

/** A live task that `t` still waits for. */
export const waitsSql = (t: string) => `EXISTS (SELECT 1 FROM "task_links" wl
    JOIN "task_instance_entity" w ON w."task_id" = wl."before_id"
   WHERE wl."after_id" = "${t}"."task_id" AND wl."removed_at" IS NULL
     AND w."deletedAt" IS NULL AND w."status" <> 'Complete')`;

/** API_CONTRACT.links.fields.summary; null without links. */
export function linkSummarySql(t: string, viewer: string): string {
  return `CASE WHEN EXISTS (SELECT 1 FROM "task_links" l
      WHERE (l."before_id" = "${t}"."task_id" OR l."after_id" = "${t}"."task_id")
        AND l."removed_at" IS NULL) THEN json_build_object(
      'after', ${side(t, viewer, 'after_id')},
      'before', ${side(t, viewer, 'before_id')},
      'ready_at', CASE WHEN ${waitsSql(t)} THEN NULL ELSE (
        SELECT to_char(max(d."completedAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          FROM "task_links" dl
          JOIN "task_instance_entity" d ON d."task_id" = dl."before_id"
         WHERE dl."after_id" = "${t}"."task_id" AND dl."removed_at" IS NULL
           AND d."deletedAt" IS NULL AND d."status" = 'Complete') END) END`;
}
