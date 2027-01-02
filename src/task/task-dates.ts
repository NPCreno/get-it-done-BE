import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';

/**
 * FEAT-33: a start only stands with a due date on or after it. After a write
 * of `start_date` or `due_date`, in its transaction: a start that was asked for
 * and can't stand is refused; an old one the new due date passed is dropped.
 */
export async function settleStart(
  m: EntityManager,
  taskId: string,
  asked = false,
): Promise<void> {
  const bad = `"task_id" = $1 AND "start_date" IS NOT NULL
    AND ("due_date" IS NULL OR "due_date" < "start_date")`;
  if (!asked) {
    await m.query(
      `UPDATE "task_instance_entity" SET "start_date" = NULL WHERE ${bad}`,
      [taskId],
    );
    return;
  }
  const rows: unknown[] = await m.query(
    `SELECT 1 FROM "task_instance_entity" WHERE ${bad}`,
    [taskId],
  );
  if (rows.length)
    throw new BadRequestException(API_CONTRACT.tasks.messages.badStart);
}
