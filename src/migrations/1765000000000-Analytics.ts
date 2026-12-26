import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ANL-01 admin analytics (aggregates only).
 * - users: "signupMethod" (email or the provider), "signupRef" (source:
 *   ?ref=, utm_source or the referring site), "signupCampaign"
 *   (utm_campaign), "lastActiveOn" (UTC date, no time). All nullable, hidden.
 *   "signupMethod" is backfilled: a provider-made account (hasPassword
 *   false), or one whose first sign-in identity was added within 60 s of the
 *   account, gets that provider; everyone else 'email'. Nothing else changes.
 * - daily_counters (day, event, count): event counts per UTC day.
 * - daily_stats (day, metrics jsonb): the nightly rollup.
 * - job_runs: one row per run of a scheduled job (trash purge, rollup):
 *   when, how long, how many items, ok. No user data.
 * - feedback."readAt": when an admin marked it read (null = unread).
 * IF NOT EXISTS throughout; down drops what up added.
 */
export class Analytics1765000000000 implements MigrationInterface {
  name = 'Analytics1765000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "signupMethod" character varying(16) NULL,
      ADD COLUMN IF NOT EXISTS "signupRef" character varying(40) NULL,
      ADD COLUMN IF NOT EXISTS "signupCampaign" character varying(40) NULL,
      ADD COLUMN IF NOT EXISTS "lastActiveOn" date NULL`);
    await q.query(`ALTER TABLE "feedback"
      ADD COLUMN IF NOT EXISTS "readAt" TIMESTAMP WITH TIME ZONE NULL`);
    await q.query(`UPDATE "users" u SET "signupMethod" = COALESCE((
        SELECT ui."provider" FROM "user_identities" ui
         WHERE ui."user_id" = u."user_id"
           AND (u."hasPassword" = false
                OR ui."createdAt" <= (u."createdAt" AT TIME ZONE 'UTC')
                                     + interval '60 seconds')
         ORDER BY ui."createdAt" LIMIT 1), 'email')
      WHERE u."signupMethod" IS NULL`);
    await q.query(`CREATE TABLE IF NOT EXISTS "daily_counters" (
      "day" date NOT NULL,
      "event" character varying(32) NOT NULL,
      "count" integer NOT NULL DEFAULT 0,
      CONSTRAINT "PK_daily_counters" PRIMARY KEY ("day", "event"),
      CONSTRAINT "CHK_daily_counters_count" CHECK ("count" >= 0))`);
    await q.query(`CREATE TABLE IF NOT EXISTS "daily_stats" (
      "day" date NOT NULL,
      "metrics" jsonb NOT NULL,
      "computedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_daily_stats" PRIMARY KEY ("day"))`);
    await q.query(`CREATE TABLE IF NOT EXISTS "job_runs" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "job" character varying(32) NOT NULL,
      "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
      "ms" integer NOT NULL,
      "items" integer NOT NULL DEFAULT 0,
      "ok" boolean NOT NULL,
      CONSTRAINT "PK_job_runs" PRIMARY KEY ("id"))`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_job_runs_job_started" ON "job_runs" ("job", "startedAt")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "job_runs"`);
    await q.query(`ALTER TABLE "feedback" DROP COLUMN IF EXISTS "readAt"`);
    await q.query(`DROP TABLE IF EXISTS "daily_stats"`);
    await q.query(`DROP TABLE IF EXISTS "daily_counters"`);
    await q.query(`ALTER TABLE "users"
      DROP COLUMN IF EXISTS "lastActiveOn",
      DROP COLUMN IF EXISTS "signupCampaign",
      DROP COLUMN IF EXISTS "signupRef",
      DROP COLUMN IF EXISTS "signupMethod"`);
  }
}
