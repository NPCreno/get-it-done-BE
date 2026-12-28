import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-22a: private task stars, additive only. One row per user and starred
 * thing: a one-off task (`task_id`) or a whole repeating series
 * (`template_id`), never both. Cascades with the user, the task and the
 * template. IF NOT EXISTS, so a synchronize-built database is a no-op.
 * Hand-written; names match TaskStarEntity.
 */
export class TaskStars1765100000000 implements MigrationInterface {
  name = 'TaskStars1765100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "task_stars" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "starredAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_task_star" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_task_star_user_task" UNIQUE ("user_id", "task_id"),
      CONSTRAINT "UQ_task_star_user_template" UNIQUE ("user_id", "template_id"),
      CONSTRAINT "CHK_task_star_target"
        CHECK (num_nonnulls("task_id", "template_id") = 1),
      CONSTRAINT "FK_task_star_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_star_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_task_star_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_star_task" ON "task_stars" ("task_id")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_star_template" ON "task_stars" ("template_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "task_stars"`);
  }
}
