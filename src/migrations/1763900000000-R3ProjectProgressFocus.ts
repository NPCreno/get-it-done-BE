import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R3a / RB-1 (plan 55): what the projects list and the project page need.
 *
 * 1. project_entity."status" varchar(16) NOT NULL DEFAULT 'active' with
 *    CHECK in (active, finished, archived), "finishedAt" timestamptz NULL,
 *    and IDX_project_user_status on (user_id, status). Every existing project
 *    becomes active (the default fills the column).
 * 2. task_instance_entity."completedAt" timestamptz NULL, backfilled from
 *    "updatedAt" on Complete rows only. "updatedAt" is a timestamp without
 *    time zone written in UTC (Render and Neon run in UTC), so it is read
 *    AT TIME ZONE 'UTC'. IDX_task_project_completed on (project_id,
 *    completedAt). The streak, trend and heat map stay on "updatedAt".
 * 3. focus_session_entity: one Pomodoro session, idempotent per
 *    (user_id, client_id). The task and project links become NULL when the
 *    task or project row is removed; the user's sessions go with the user.
 *
 * IF NOT EXISTS / IF EXISTS everywhere, so a synchronize-built database is a
 * no-op (the backfill only fills rows still NULL). Names match
 * ProjectEntity, TaskInstanceEntity and FocusSessionEntity, so synchronize
 * finds no drift. Hand-written like the other migrations.
 */
export class R3ProjectProgressFocus1763900000000 implements MigrationInterface {
  name = 'R3ProjectProgressFocus1763900000000';

  public async up(q: QueryRunner): Promise<void> {
    // 1. Project status
    await q.query(`ALTER TABLE "project_entity"
      ADD COLUMN IF NOT EXISTS "status" character varying(16) NOT NULL DEFAULT 'active'`);
    await q.query(`ALTER TABLE "project_entity"
      ADD COLUMN IF NOT EXISTS "finishedAt" TIMESTAMP WITH TIME ZONE NULL`);
    await q.query(
      `ALTER TABLE "project_entity" DROP CONSTRAINT IF EXISTS "CHK_project_status"`,
    );
    await q.query(`ALTER TABLE "project_entity" ADD CONSTRAINT "CHK_project_status"
      CHECK ("status" IN ('active', 'finished', 'archived'))`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_project_user_status"
      ON "project_entity" ("user_id", "status")`);

    // 2. Task completion time
    await q.query(`ALTER TABLE "task_instance_entity"
      ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP WITH TIME ZONE NULL`);
    await q.query(`UPDATE "task_instance_entity"
         SET "completedAt" = "updatedAt" AT TIME ZONE 'UTC'
       WHERE "status" = 'Complete' AND "completedAt" IS NULL`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_task_project_completed"
      ON "task_instance_entity" ("project_id", "completedAt")`);

    // 3. Focus sessions
    await q.query(`CREATE TABLE IF NOT EXISTS "focus_session_entity" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "client_id" uuid NOT NULL,
      "task_id" character varying NULL,
      "project_id" character varying NULL,
      "started_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "ended_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "minutes" integer NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_focus_session" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_focus_session_client" UNIQUE ("user_id", "client_id"),
      CONSTRAINT "CHK_focus_session_minutes" CHECK ("minutes" BETWEEN 1 AND 180),
      CONSTRAINT "FK_focus_session_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_focus_session_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE SET NULL,
      CONSTRAINT "FK_focus_session_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE SET NULL)`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_focus_session_user_ended"
      ON "focus_session_entity" ("user_id", "ended_at")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_focus_session_project_ended"
      ON "focus_session_entity" ("project_id", "ended_at")`);
  }

  /** Drops everything up() added; focus sessions and completion times go with it. */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "focus_session_entity"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_task_project_completed"`);
    await q.query(
      `ALTER TABLE "task_instance_entity" DROP COLUMN IF EXISTS "completedAt"`,
    );
    await q.query(`DROP INDEX IF EXISTS "IDX_project_user_status"`);
    await q.query(
      `ALTER TABLE "project_entity" DROP CONSTRAINT IF EXISTS "CHK_project_status"`,
    );
    await q.query(
      `ALTER TABLE "project_entity" DROP COLUMN IF EXISTS "finishedAt"`,
    );
    await q.query(
      `ALTER TABLE "project_entity" DROP COLUMN IF EXISTS "status"`,
    );
  }
}
