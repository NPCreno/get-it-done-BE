import { EntityManager } from 'typeorm';

/** Everyone's private marks on a task: stars (FEAT-22a) and tags (FEAT-26). */
const TABLES = ['task_stars', 'task_tags'] as const;

/** FEAT-29: its comments go the same way, and how far each person has read. */
const COMMENTS = ['task_comments', 'task_comment_reads'] as const;

/** A task started repeating: its marks go to the whole series. */
export async function marksToSeries(
  m: EntityManager,
  taskId: string,
  templateId: number,
): Promise<void> {
  for (const table of [...TABLES, ...COMMENTS])
    await m.query(
      `UPDATE "${table}" SET "template_id" = $2, "task_id" = NULL
        WHERE "task_id" = $1`,
      [taskId, templateId],
    );
}

/** A series stopped: its marks stay on the copy that goes on as a task. */
export async function marksToTask(
  m: EntityManager,
  templateId: number,
  taskId: string,
): Promise<void> {
  for (const table of [...TABLES, 'task_comments', 'task_activity'])
    await m.query(
      `UPDATE "${table}" SET "task_id" = $2, "template_id" = NULL
        WHERE "template_id" = $1`,
      [templateId, taskId],
    );
  // Someone may have read both the series and this copy: the later one counts.
  await m.query(
    `INSERT INTO "task_comment_reads" ("user_id", "task_id", "last_read_at")
     SELECT "user_id", $2, "last_read_at" FROM "task_comment_reads"
      WHERE "template_id" = $1
     ON CONFLICT ("user_id", "task_id") DO UPDATE SET "last_read_at" =
       GREATEST("task_comment_reads"."last_read_at", EXCLUDED."last_read_at")`,
    [templateId, taskId],
  );
  await m.query(`DELETE FROM "task_comment_reads" WHERE "template_id" = $1`, [
    templateId,
  ]);
}
