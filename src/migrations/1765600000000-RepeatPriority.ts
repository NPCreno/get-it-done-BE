import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A repeating task keeps the priority it was made with: every new copy used to
 * be Medium. One nullable column; null (the templates made before this) still
 * means Medium, so no existing row changes. IF NOT EXISTS, so a
 * synchronize-built database is a no-op.
 */
export class RepeatPriority1765600000000 implements MigrationInterface {
  name = 'RepeatPriority1765600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "task_template_entity"
      ADD COLUMN IF NOT EXISTS "priority" character varying(10) NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "task_template_entity" DROP COLUMN IF EXISTS "priority"`,
    );
  }
}
