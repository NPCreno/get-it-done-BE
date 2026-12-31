import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-23a: one user's sort for each of their task lists, additive only.
 * - sort_prefs: the chosen field and direction per list. `project_id` is set
 *   for a project's list, so the row goes with the project.
 * - manual_rank: the user's own order of a list, a fractional key per task
 *   (`src/task/position-key.ts`), byte order (COLLATE "C").
 * Cascades with the user, the project and the task. IF NOT EXISTS, so a
 * synchronize-built database is a no-op. Hand-written; names match
 * SortPrefEntity and ManualRankEntity.
 */
export class TaskSorts1765200000000 implements MigrationInterface {
  name = 'TaskSorts1765200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "sort_prefs" (
      "user_id" character varying NOT NULL,
      "list_key" character varying(140) NOT NULL,
      "project_id" character varying NULL,
      "field" character varying(16) NOT NULL,
      "dir" character varying(4) NOT NULL,
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_sort_prefs" PRIMARY KEY ("user_id", "list_key"),
      CONSTRAINT "FK_sort_prefs_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_sort_prefs_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE CASCADE)`);
    await q.query(`CREATE TABLE IF NOT EXISTS "manual_rank" (
      "user_id" character varying NOT NULL,
      "list_key" character varying(140) NOT NULL,
      "task_id" character varying NOT NULL,
      "rank" character varying COLLATE "C" NOT NULL,
      CONSTRAINT "PK_manual_rank" PRIMARY KEY ("user_id", "list_key", "task_id"),
      CONSTRAINT "FK_manual_rank_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_manual_rank_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_manual_rank_task" ON "manual_rank" ("task_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "manual_rank"`);
    await q.query(`DROP TABLE IF EXISTS "sort_prefs"`);
  }
}
