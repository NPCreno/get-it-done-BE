import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-33: an optional first day on a task, for the project timeline. One new
 * nullable column without a default, so no row is rewritten. IF NOT EXISTS, so
 * a synchronize-built database is a no-op. Hand-written.
 */
export class TaskStart1766000000000 implements MigrationInterface {
  name = 'TaskStart1766000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "task_instance_entity" ADD COLUMN IF NOT EXISTS "start_date" TIMESTAMP NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "task_instance_entity" DROP COLUMN IF EXISTS "start_date"`,
    );
  }
}
