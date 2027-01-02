/**
 * R4a R4NotificationPreferences migration on production's shape (every
 * migration through R3ProjectProgressFocus): the entities' schema minus the
 * six users columns, notifications."dedupeKey", UQ_notification_dedupe and
 * the four enum values, with the earlier migrations recorded as run. Exactly
 * one migration runs, a second run does nothing, synchronize finds no drift,
 * existing rows get the defaults, and up -> down -> up works with data.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';

const DB = 'getitdone_test_rfour_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'R4NotificationPreferences1764000000000';
const OLD_TYPES = [
  'achievement',
  'milestone',
  'streak',
  'levelUp',
  'reward',
  'taskDue',
  'assignment',
];
/** Added by later migrations; here from the start, so only R4a's drift shows. */
const LATER_TYPES = ['comment', 'mention', 'ready'];
const USER_COLUMNS = [
  'notifyTaskReminders',
  'notifyFocusFinished',
  'notifyDailySummary',
  'notifyWeeklyRecap',
  'timeZone',
  'passwordChangedAt',
];

function allMigrations(): (new () => MigrationInterface)[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .sort()
    .map((f) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(join(MIGRATIONS_DIR, f)) as Record<string, unknown>;
      return Object.values(mod).find(
        (v) => typeof v === 'function',
      ) as new () => MigrationInterface;
    });
}

describe('R4NotificationPreferences migration (R4a)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const userColumns = async () =>
    await ds.query<Record<string, string | null>[]>(
      `SELECT column_name, data_type, is_nullable, column_default,
              character_maximum_length
         FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = ANY($1)
        ORDER BY column_name`,
      [USER_COLUMNS],
    );
  const enumValues = async () =>
    (
      await ds.query<{ v: string }[]>(
        `SELECT unnest(enum_range(NULL::notifications_type_enum))::text AS v`,
      )
    ).map((r) => r.v);
  const hasDedupe = async () =>
    (
      await ds.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_name = 'notifications' AND column_name = 'dedupeKey'`,
      )
    ).length === 1;

  beforeEach(async () => {
    await resetDatabase(BASE_URL, DB);
    const sync = new DataSource({
      type: 'postgres',
      url: URL,
      entities: ENTITIES,
      synchronize: true,
    });
    await sync.initialize();
    await sync.destroy();

    ds = new DataSource({
      type: 'postgres',
      url: URL,
      entities: ENTITIES,
      migrations,
      migrationsTransactionMode: 'all',
    });
    await ds.initialize();
    // Production today: none of R4a's schema.
    await ds.query(`DROP INDEX "UQ_notification_dedupe"`);
    await ds.query(`ALTER TABLE "notifications" DROP COLUMN "dedupeKey"`);
    await ds.query(
      `ALTER TABLE "users" ${USER_COLUMNS.map((c) => `DROP COLUMN "${c}"`).join(', ')}`,
    );
    await ds.query(
      `ALTER TABLE "notifications" ALTER COLUMN "type" TYPE varchar`,
    );
    await ds.query(`DROP TYPE "notifications_type_enum"`);
    await ds.query(
      `CREATE TYPE "notifications_type_enum" AS ENUM (${[...OLD_TYPES, ...LATER_TYPES].map((t) => `'${t}'`).join(', ')})`,
    );
    await ds.query(`ALTER TABLE "notifications" ALTER COLUMN "type"
      TYPE "notifications_type_enum" USING "type"::"notifications_type_enum"`);
    await ds.query(`CREATE TABLE "migrations" (
      "id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    for (const M of migrations.filter((m) => new m().name !== NAME)) {
      const name = new M().name as string;
      await ds.query(
        `INSERT INTO "migrations" ("timestamp", "name") VALUES ($1, $2)`,
        [name.match(/(\d{13})$/)![1], name],
      );
    }
    // Existing users and notifications.
    await ds.query(`INSERT INTO users (fullname, user_id, username, email, password, tier, "enableNotifications")
      VALUES ('U', 'U', 'u', 'u@example.com', 'x', 'free', 'true'),
             ('V', 'V', 'v', 'v@example.com', 'x', 'free', NULL)`);
    await ds.query(`INSERT INTO notifications (notif_id, user_id, type, title, message, read)
      VALUES ('n1', 'U', 'milestone', 'M', 'm', false),
             ('n2', 'U', 'assignment', 'A', 'a', true)`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('RM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('RM2 columns, defaults for existing rows, enum values, data kept (rehearsal check)', async () => {
    await ds.runMigrations();
    expect(await userColumns()).toEqual([
      {
        column_name: 'notifyDailySummary',
        data_type: 'boolean',
        is_nullable: 'NO',
        column_default: 'true',
        character_maximum_length: null,
      },
      {
        column_name: 'notifyFocusFinished',
        data_type: 'boolean',
        is_nullable: 'NO',
        column_default: 'true',
        character_maximum_length: null,
      },
      {
        column_name: 'notifyTaskReminders',
        data_type: 'boolean',
        is_nullable: 'NO',
        column_default: 'true',
        character_maximum_length: null,
      },
      {
        column_name: 'notifyWeeklyRecap',
        data_type: 'boolean',
        is_nullable: 'NO',
        column_default: 'false',
        character_maximum_length: null,
      },
      {
        column_name: 'passwordChangedAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'YES',
        column_default: null,
        character_maximum_length: null,
      },
      {
        column_name: 'timeZone',
        data_type: 'character varying',
        is_nullable: 'YES',
        column_default: null,
        character_maximum_length: 64,
      },
    ]);
    expect(
      await ds.query(
        `SELECT user_id, "notifyTaskReminders", "notifyFocusFinished", "notifyDailySummary",
                "notifyWeeklyRecap", "timeZone", "passwordChangedAt", "enableNotifications"
           FROM users ORDER BY user_id`,
      ),
    ).toEqual([
      {
        user_id: 'U',
        notifyTaskReminders: true,
        notifyFocusFinished: true,
        notifyDailySummary: true,
        notifyWeeklyRecap: false,
        timeZone: null,
        passwordChangedAt: null,
        enableNotifications: 'true',
      },
      {
        user_id: 'V',
        notifyTaskReminders: true,
        notifyFocusFinished: true,
        notifyDailySummary: true,
        notifyWeeklyRecap: false,
        timeZone: null,
        passwordChangedAt: null,
        enableNotifications: null,
      },
    ]);
    expect(await enumValues()).toEqual([
      ...OLD_TYPES,
      ...LATER_TYPES,
      'focusFinished',
      'dailySummary',
      'projectProgress',
      'info',
    ]);
    expect(
      await ds.query(
        `SELECT notif_id, type, "dedupeKey" FROM notifications ORDER BY notif_id`,
      ),
    ).toEqual([
      { notif_id: 'n1', type: 'milestone', dedupeKey: null },
      { notif_id: 'n2', type: 'assignment', dedupeKey: null },
    ]);
  });

  it('RM3 the dedupe index: one row per (user, key); NULL keys are free', async () => {
    await ds.runMigrations();
    const insert = (id: string, user: string, key: string | null) =>
      ds.query(
        `INSERT INTO notifications (notif_id, user_id, type, title, message, read, "dedupeKey")
         VALUES ($1, $2, 'info', 't', 'm', false, $3)
         ON CONFLICT ("user_id", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
         RETURNING notif_id`,
        [id, user, key],
      );
    expect(await insert('a', 'U', 'k')).toHaveLength(1);
    expect(await insert('b', 'U', 'k')).toHaveLength(0);
    expect(await insert('c', 'V', 'k')).toHaveLength(1);
    expect(await insert('d', 'U', null)).toHaveLength(1);
    expect(await insert('e', 'U', null)).toHaveLength(1);
  });

  it('RM4 up -> down -> up with data; down keeps the enum values and rows', async () => {
    await ds.runMigrations();
    await ds.query(
      `UPDATE users SET "notifyDailySummary" = false, "timeZone" = 'Asia/Manila' WHERE user_id = 'U'`,
    );
    await ds.query(`INSERT INTO notifications (notif_id, user_id, type, title, message, read, "dedupeKey")
      VALUES ('s1', 'U', 'dailySummary', 'S', 's', false, 'summary:2026-11-29')`);
    await ds.undoLastMigration();
    expect(await userColumns()).toEqual([]);
    expect(await hasDedupe()).toBe(false);
    expect(await enumValues()).toContain('dailySummary');
    expect(
      (await ds.query(`SELECT count(*)::int AS n FROM notifications`))[0].n,
    ).toBe(3);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await hasDedupe()).toBe(true);
    expect(
      (
        await ds.query(
          `SELECT "notifyDailySummary", "timeZone" FROM users WHERE user_id = 'U'`,
        )
      )[0],
    ).toEqual({ notifyDailySummary: true, timeZone: null });
    expect(await drift()).toEqual([]);
  });
});
