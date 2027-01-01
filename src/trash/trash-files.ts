import { ConflictException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';

const T = API_CONTRACT.trash;

/**
 * FEAT-31: a removed file in the trash. It has no `trash_items` row: the file's
 * own `deleted_at` and `deleted_by` say it is there, and its id is the entry's.
 */

/** The task it is on (`f`): of a series, the day it was added to, or the newest. */
const taskOf = `LEFT JOIN LATERAL (SELECT x."task_id", x."project_id", x."deletedAt"
     FROM "task_instance_entity" x
    WHERE x."task_id" = f."task_id" OR x."templateId" = f."template_id"
    ORDER BY x."deletedAt" IS NULL DESC, x."task_id" = f."added_on" DESC,
             x."occurrenceDate" DESC NULLS LAST LIMIT 1) t ON true`;

/** The rows of TrashService.list for files; `$1` who, `$2` the oldest, `$3` the days. */
export const trashedFilesSql = `SELECT f."id", 'file' AS "kind", f."name" AS "title",
       f."deleted_at" AS "trashedAt",
       f."deleted_at" + make_interval(days => $3) AS "purgeAt",
       t."project_id", p."title" AS "project_title",
       NULL::timestamp AS "due_date", NULL::int AS "count"
  FROM "task_files" f ${taskOf}
  LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
 WHERE f."deleted_by" = $1 AND f."deleted_at" > $2::timestamptz`;

/** Null when `id` is no file in this trash. */
export async function restoreFile(
  m: EntityManager,
  id: string,
  userId: string,
  cutoff: string,
  projectOk: (projectId: string | null) => Promise<void>,
): Promise<{ task_id: string; project_id: string | null } | null> {
  const [f]: {
    task_id: string | null;
    project_id: string | null;
    gone: boolean;
  }[] = await m.query(
    `SELECT t."task_id", t."project_id", t."deletedAt" IS NOT NULL AS "gone"
       FROM "task_files" f ${taskOf}
      WHERE f."id" = $1 AND f."deleted_by" = $2 AND f."deleted_at" > $3::timestamptz
      FOR UPDATE OF f`,
    [id, userId, cutoff],
  );
  if (!f) return null;
  if (!f.task_id) throw new NotFoundException(T.messages.notFound);
  await projectOk(f.project_id);
  if (f.gone) throw new ConflictException(T.messages.taskInTrash);
  await m.query(
    `UPDATE "task_files" SET "deleted_at" = NULL, "deleted_by" = NULL WHERE "id" = $1`,
    [id],
  );
  return { task_id: f.task_id, project_id: f.project_id };
}

/** True when `id` was a file in this trash. The FE's sweep takes the bytes. */
export async function deleteFileForever(
  m: EntityManager,
  id: string,
  userId: string,
): Promise<boolean> {
  const [rows]: [unknown[], number] = await m.query(
    `DELETE FROM "task_files"
      WHERE "id" = $1 AND "deleted_by" = $2 AND "deleted_at" IS NOT NULL RETURNING "id"`,
    [id, userId],
  );
  return rows.length > 0;
}

/**
 * Files past their time in the trash (or in a comment deleted that long ago),
 * and ones chosen for a comment that was not sent within a day.
 */
export async function purgeFiles(
  m: EntityManager,
  cutoff: string,
  now: Date,
): Promise<number> {
  const [rows]: [unknown[], number] = await m.query(
    `DELETE FROM "task_files" f
      WHERE f."deleted_at" < $1::timestamptz
         OR (f."in_comment" AND f."comment_id" IS NULL
             AND f."created_at" < $2::timestamptz - interval '1 day')
         OR EXISTS (SELECT 1 FROM "task_comments" c
              WHERE c."id" = f."comment_id" AND c."deleted_at" < $1::timestamptz)
      RETURNING f."id"`,
    [cutoff, now.toISOString()],
  );
  return rows.length;
}
