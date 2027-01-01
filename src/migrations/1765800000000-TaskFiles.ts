import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-31: files on a task. One new table; no existing row or table changes.
 * A row belongs to one task or to one repeating series, as a comment does.
 * IF NOT EXISTS, so a synchronize-built database is a no-op. Hand-written;
 * names match TaskFileEntity.
 */
export class TaskFiles1765800000000 implements MigrationInterface {
  name = 'TaskFiles1765800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "task_files" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "added_on" character varying NOT NULL,
      "user_id" character varying NOT NULL,
      "in_comment" boolean NOT NULL DEFAULT false,
      "comment_id" uuid NULL,
      "name" character varying(255) NOT NULL,
      "mime" character varying(100) NOT NULL,
      "bytes" integer NOT NULL,
      "width" integer NULL,
      "height" integer NULL,
      "url" character varying(500) NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "deleted_at" TIMESTAMP WITH TIME ZONE NULL,
      "deleted_by" character varying NULL,
      CONSTRAINT "PK_task_file" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_task_file_url" UNIQUE ("url"),
      CONSTRAINT "CHK_task_file_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "CHK_task_file_bytes" CHECK ("bytes" > 0),
      CONSTRAINT "FK_task_file_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_file_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_file_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_file_comment" FOREIGN KEY ("comment_id")
        REFERENCES "task_comments"("id") ON DELETE CASCADE)`);
    for (const column of [
      'task_id',
      'template_id',
      'comment_id',
      'user_id',
      'deleted_by',
    ])
      await q.query(
        `CREATE INDEX IF NOT EXISTS "IDX_task_file_${column}" ON "task_files" ("${column}")`,
      );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "task_files"`);
  }
}
