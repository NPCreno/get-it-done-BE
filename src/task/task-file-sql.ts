import { commentOn, commentSeen } from './task-comment-sql';

/**
 * FEAT-31: the SQL rules every read of files shares. `t` is a task row's
 * alias, `f` a file's, `viewer` a bound parameter (`$2`).
 */

/** File `f` is on task `t`: on it, or on the series it is a copy of. */
export const fileOn = (t: string) =>
  `(f."task_id" = "${t}"."task_id" OR f."template_id" = "${t}"."templateId")`;

/** Where its line is in the task's description; 0 when it has none there. */
const placeIn = (t: string) =>
  `position('file:' || f."id" IN COALESCE("${t}"."description", ''))`;

/**
 * What the viewer finds on this task: a file of its description (on a series,
 * of this day), or of a comment they may read. Use with fileOn.
 */
export const fileSeen = (t: string, viewer: string) =>
  `(f."deleted_at" IS NULL AND CASE WHEN f."in_comment"
     THEN EXISTS (SELECT 1 FROM "task_comments" c WHERE c."id" = f."comment_id"
            AND c."deleted_at" IS NULL AND ${commentOn(t)} AND ${commentSeen(viewer)})
     ELSE f."added_on" = "${t}"."task_id" OR ${placeIn(t)} > 0 END)`;

/** As they read: the description's in its order, the ones it has no line for, the comments'. */
export const fileOrder = (t: string) =>
  `f."in_comment", NULLIF(${placeIn(t)}, 0) NULLS LAST, f."created_at", f."id"`;

/** For a list row: how many, how many pictures, and the first picture. */
export function fileSummarySql(t: string, viewer: string): string {
  return `(SELECT json_build_object(
      'count', count(*),
      'images', count(*) FILTER (WHERE f."mime" LIKE 'image/%'),
      'first', (array_agg(f."id" ORDER BY ${fileOrder(t)})
        FILTER (WHERE f."mime" LIKE 'image/%'))[1])
    FROM "task_files" f WHERE ${fileOn(t)} AND ${fileSeen(t, viewer)}
   HAVING count(*) > 0)`;
}

/** The files of comment `c`, as API_CONTRACT.files.fields.commentFile. */
export const commentFilesSql = `(SELECT COALESCE(json_agg(json_build_object(
      'id', f."id", 'name', f."name", 'mime', f."mime", 'bytes', f."bytes",
      'width', f."width", 'height', f."height") ORDER BY f."created_at", f."id"), '[]'::json)
    FROM "task_files" f WHERE f."comment_id" = c."id" AND f."deleted_at" IS NULL)`;
