/**
 * FEAT-29: the SQL rules every read of comments shares. `t` is a task row's
 * alias, `viewer` a bound parameter (`$2`).
 */

/** Comment `c` is on task `t`: on it, or on the series it is a copy of. */
export const commentOn = (t: string) =>
  `(c."task_id" = "${t}"."task_id" OR c."template_id" = "${t}"."templateId")`;

/** A note made while the project had nobody else on it is only its author's. */
export const commentSeen = (viewer: string) =>
  `(c."shared" OR c."user_id" = ${viewer})`;

/**
 * Someone else wrote it after I last read here (and after I joined). Needs the
 * comment's read row joined as `r` (readJoin) in scope.
 */
export const commentUnread = (t: string, viewer: string) =>
  `(c."user_id" <> ${viewer} AND c."created_at" > COALESCE(GREATEST(r."last_read_at",
     (SELECT pm."created_at" FROM "project_members" pm
       WHERE pm."project_id" = "${t}"."project_id" AND pm."user_id" = ${viewer})),
     '-infinity'))`;

export const readJoin = (viewer: string) =>
  `LEFT JOIN "task_comment_reads" r ON r."user_id" = ${viewer}
     AND (r."task_id" = c."task_id" OR r."template_id" = c."template_id")`;

/**
 * For a list row: how many comments, how many new to me, and the one to show
 * (a new one that mentions me, else the newest).
 */
export function commentSummarySql(t: string, viewer: string): string {
  return `(SELECT json_build_object(
      'count', count(*), 'unread', count(*) FILTER (WHERE x."unread"),
      'last', (array_agg(json_build_object('id', x."id", 'user_id', x."user_id",
          'username', x."username", 'body', x."body", 'files', x."files", 'mentions', x."mentions",
          'created_at',
          to_char(x."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        ORDER BY (x."unread" AND x."me") DESC, x."created_at" DESC, x."id" DESC))[1])
    FROM (SELECT c."id", c."user_id", cu."username", left(c."body", 200) AS "body",
                 c."mentions", c."created_at",
                 (SELECT count(*)::int FROM "task_files" cf
                   WHERE cf."comment_id" = c."id" AND cf."deleted_at" IS NULL) AS "files",
                 ${commentUnread(t, viewer)} AS "unread",
                 c."mentions" @> jsonb_build_array(jsonb_build_object('user_id', ${viewer}::text)) AS "me"
            FROM "task_comments" c
            JOIN "users" cu ON cu."user_id" = c."user_id"
            ${readJoin(viewer)}
           WHERE ${commentOn(t)} AND c."deleted_at" IS NULL
             AND ${commentSeen(viewer)}) x
   HAVING count(*) > 0)`;
}
