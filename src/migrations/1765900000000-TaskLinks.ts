import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-32: "this task comes after that one". One new table and one
 * notification kind; no existing row or table changes. A link is between two
 * tasks, never a series: the next copy of a repeating task starts free. IF NOT
 * EXISTS, so a synchronize-built database is a no-op. Hand-written; names
 * match TaskLinkEntity.
 */
export class TaskLinks1765900000000 implements MigrationInterface {
  name = 'TaskLinks1765900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "task_links" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "before_id" character varying NOT NULL,
      "after_id" character varying NOT NULL,
      "created_by" character varying NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "removed_at" TIMESTAMP WITH TIME ZONE NULL,
      CONSTRAINT "PK_task_link" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_task_link_pair" UNIQUE ("before_id", "after_id"),
      CONSTRAINT "CHK_task_link_self" CHECK ("before_id" <> "after_id"),
      CONSTRAINT "FK_task_link_before" FOREIGN KEY ("before_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_link_after" FOREIGN KEY ("after_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_link_user" FOREIGN KEY ("created_by")
        REFERENCES "users"("user_id") ON DELETE SET NULL)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_link_after" ON "task_links" ("after_id")`,
    );
    await q.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'ready'`,
    );
  }

  /** Postgres can't drop an enum value: the kind stays (harmless). */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "task_links"`);
  }
}
