import { EntityManager } from 'typeorm';

/** Everyone's private marks on a task: stars (FEAT-22a) and tags (FEAT-26). */
const TABLES = ['task_stars', 'task_tags'] as const;

/** A task started repeating: its marks go to the whole series. */
export async function marksToSeries(
  m: EntityManager,
  taskId: string,
  templateId: number,
): Promise<void> {
  for (const table of TABLES)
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
  for (const table of TABLES)
    await m.query(
      `UPDATE "${table}" SET "task_id" = $2, "template_id" = NULL
        WHERE "template_id" = $1`,
      [templateId, taskId],
    );
}
