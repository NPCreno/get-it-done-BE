import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-26: private tags, three new tables, no existing row changes.
 * - tags: a user's own tags; `name_key` is the lower-cased name (unique per user).
 * - task_tags: a tag on a one-off task (`task_id`) or on a whole repeating
 *   series (`template_id`), never both, like task_stars.
 * - tag_filters: the tag filter a user left on each of their lists.
 * Everything cascades with the user, the tag, the task, the template and the
 * project. IF NOT EXISTS, so a synchronize-built database is a no-op.
 * Hand-written; names match the entities.
 */
export class Tags1765400000000 implements MigrationInterface {
  name = 'Tags1765400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "tags" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "name" character varying(30) NOT NULL,
      "name_key" character varying(90) NOT NULL,
      "color" character varying(10) NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_tag" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_tag_user_name" UNIQUE ("user_id", "name_key"),
      CONSTRAINT "FK_tag_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(`CREATE TABLE IF NOT EXISTS "task_tags" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "tag_id" uuid NOT NULL,
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "pos" smallint NOT NULL DEFAULT 0,
      CONSTRAINT "PK_task_tag" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_task_tag_task" UNIQUE ("tag_id", "task_id"),
      CONSTRAINT "UQ_task_tag_template" UNIQUE ("tag_id", "template_id"),
      CONSTRAINT "CHK_task_tag_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "FK_task_tag_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_tag_tag" FOREIGN KEY ("tag_id")
        REFERENCES "tags"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_tag_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_tag_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_tag_task" ON "task_tags" ("task_id")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_tag_template" ON "task_tags" ("template_id")`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS "tag_filters" (
      "user_id" character varying NOT NULL,
      "list_key" character varying(140) NOT NULL,
      "project_id" character varying NULL,
      "tags" uuid array NOT NULL,
      "match" character varying(3) NOT NULL DEFAULT 'all',
      CONSTRAINT "PK_tag_filter" PRIMARY KEY ("user_id", "list_key"),
      CONSTRAINT "FK_tag_filter_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_tag_filter_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE CASCADE)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "tag_filters"`);
    await q.query(`DROP TABLE IF EXISTS "task_tags"`);
    await q.query(`DROP TABLE IF EXISTS "tags"`);
  }
}
