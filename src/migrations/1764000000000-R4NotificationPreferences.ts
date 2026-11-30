import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R4a / RB-2 (plan 55-r4a): notification switches, the user's time zone, the
 * password date, and the dedupe key for server-made notifications.
 *
 * 1. users: notifyTaskReminders, notifyFocusFinished, notifyDailySummary
 *    (boolean NOT NULL DEFAULT true), notifyWeeklyRecap (DEFAULT false,
 *    stored only: email needs FEAT-02), timeZone varchar(64) NULL (IANA name;
 *    NULL = UTC), passwordChangedAt timestamptz NULL (unknown before this).
 *    `enableNotifications` stays: nothing reads it; a later cleanup drops it.
 * 2. notifications_type_enum (the name CatchUpBaseline creates) gains
 *    focusFinished, dailySummary, projectProgress and info. Postgres 12+
 *    allows ADD VALUE inside the migration transaction as long as the same
 *    transaction does not use the value; nothing here writes a row.
 * 3. notifications."dedupeKey" varchar(120) NULL with the unique partial
 *    index UQ_notification_dedupe on (user_id, "dedupeKey") WHERE
 *    "dedupeKey" IS NOT NULL: a scheduled notification is inserted with
 *    ON CONFLICT DO NOTHING, so it exists at most once per user. Old rows
 *    keep NULL and are not constrained.
 *
 * IF NOT EXISTS everywhere: a no-op on a database built by synchronize.
 * Names match UserEntity and NotificationsEntity.
 */
export class R4NotificationPreferences1764000000000
  implements MigrationInterface
{
  name = 'R4NotificationPreferences1764000000000';

  public async up(q: QueryRunner): Promise<void> {
    // 1. users
    await q.query(`ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "notifyTaskReminders" boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS "notifyFocusFinished" boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS "notifyDailySummary" boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS "notifyWeeklyRecap" boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "timeZone" character varying(64) NULL,
      ADD COLUMN IF NOT EXISTS "passwordChangedAt" TIMESTAMP WITH TIME ZONE NULL`);

    // 2. enum values (cannot be removed on down)
    for (const v of [
      'focusFinished',
      'dailySummary',
      'projectProgress',
      'info',
    ])
      await q.query(
        `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS '${v}'`,
      );

    // 3. dedupe key
    await q.query(`ALTER TABLE "notifications"
      ADD COLUMN IF NOT EXISTS "dedupeKey" character varying(120) NULL`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_notification_dedupe"
      ON "notifications" ("user_id", "dedupeKey") WHERE "dedupeKey" IS NOT NULL`);
  }

  /**
   * Drops the columns and the index. Postgres cannot remove an enum value, so
   * the four new values stay in notifications_type_enum (harmless), and rows
   * of those kinds stay too.
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_notification_dedupe"`);
    await q.query(
      `ALTER TABLE "notifications" DROP COLUMN IF EXISTS "dedupeKey"`,
    );
    await q.query(`ALTER TABLE "users"
      DROP COLUMN IF EXISTS "passwordChangedAt",
      DROP COLUMN IF EXISTS "timeZone",
      DROP COLUMN IF EXISTS "notifyWeeklyRecap",
      DROP COLUMN IF EXISTS "notifyDailySummary",
      DROP COLUMN IF EXISTS "notifyFocusFinished",
      DROP COLUMN IF EXISTS "notifyTaskReminders"`);
  }
}
