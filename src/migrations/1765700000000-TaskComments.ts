import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-29: comments and activity on a task. Three new tables (comments, how
 * far each person has read, what changed), one nullable column on `users`
 * (the timeline filter) and two notification kinds. No existing row changes.
 * A row belongs to one task or to one repeating series, as a star or a tag
 * does. IF NOT EXISTS, so a synchronize-built database is a no-op.
 * Hand-written; names match the entities.
 */
export class TaskComments1765700000000 implements MigrationInterface {
  name = 'TaskComments1765700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "task_comments" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "user_id" character varying NOT NULL,
      "body" text NOT NULL,
      "mentions" jsonb NOT NULL DEFAULT '[]',
      "shared" boolean NOT NULL DEFAULT false,
      "previous_body" text NULL,
      "edited_at" TIMESTAMP WITH TIME ZONE NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "deleted_at" TIMESTAMP WITH TIME ZONE NULL,
      "deleted_by" character varying NULL,
      CONSTRAINT "PK_task_comment" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_task_comment_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "FK_task_comment_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_comment_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_comment_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_comment_task" ON "task_comments" ("task_id", "created_at")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_comment_template" ON "task_comments" ("template_id", "created_at")`,
    );

    await q.query(`CREATE TABLE IF NOT EXISTS "task_comment_reads" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "last_read_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      CONSTRAINT "PK_task_comment_read" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_task_comment_read_task" UNIQUE ("user_id", "task_id"),
      CONSTRAINT "UQ_task_comment_read_template" UNIQUE ("user_id", "template_id"),
      CONSTRAINT "CHK_task_comment_read_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "FK_task_comment_read_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_comment_read_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_comment_read_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE)`);

    await q.query(`CREATE TABLE IF NOT EXISTS "task_activity" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "user_id" character varying NULL,
      "kind" character varying(16) NOT NULL,
      "from" jsonb NULL,
      "to" jsonb NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_task_activity" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_task_activity_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "FK_task_activity_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE SET NULL,
      CONSTRAINT "FK_task_activity_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_activity_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_activity_task" ON "task_activity" ("task_id", "created_at")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_activity_template" ON "task_activity" ("template_id", "created_at")`,
    );

    await q.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "commentFilter" character varying(10) NULL`,
    );
    for (const v of ['comment', 'mention'])
      await q.query(
        `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS '${v}'`,
      );
  }

  /** Postgres can't drop an enum value: the two kinds stay (harmless). */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "commentFilter"`);
    await q.query(`DROP TABLE IF EXISTS "task_activity"`);
    await q.query(`DROP TABLE IF EXISTS "task_comment_reads"`);
    await q.query(`DROP TABLE IF EXISTS "task_comments"`);
  }
}
