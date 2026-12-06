/**
 * BUG-09a / BUG-10 RecurringOccurrences migration on production's shape
 * (every migration through R4NotificationPreferences): the entities' schema
 * without task_instance_entity."occurrenceDate" and its index, and with
 * users."identityChangedAt" NOT NULL DEFAULT now(), the earlier migrations
 * recorded as run. Exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, the backfill dates generated instances and
 * leaves duplicates NULL, unchanged accounts get a NULL identityChangedAt,
 * and up -> down -> up works with data.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';

const DB = 'getitdone_test_recurring_occurrences_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'RecurringOccurrences1764100000000';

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

describe('RecurringOccurrences migration (BUG-09a, BUG-10)', () => {
  let ds: DataSource;
  let tmpl: number;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const occurrences = async () =>
    await ds.query<{ task_id: string; d: string | null }[]>(
      `SELECT task_id, "occurrenceDate"::text AS d
         FROM task_instance_entity ORDER BY task_id`,
    );
  const identity = async () =>
    await ds.query<{ user_id: string; unset: boolean }[]>(
      `SELECT user_id, "identityChangedAt" IS NULL AS unset
         FROM users ORDER BY user_id`,
    );
  const identityColumn = async () =>
    (
      await ds.query<Record<string, string | null>[]>(
        `SELECT is_nullable, column_default FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'identityChangedAt'`,
      )
    )[0];
  const hasOccurrence = async () =>
    (
      await ds.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_name = 'task_instance_entity'
            AND column_name = 'occurrenceDate'`,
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
    // Production today: no occurrenceDate, identityChangedAt NOT NULL now().
    await ds.query(`DROP INDEX "UQ_task_template_occurrence"`);
    await ds.query(
      `ALTER TABLE "task_instance_entity" DROP COLUMN "occurrenceDate"`,
    );
    await ds.query(`ALTER TABLE "users"
      ALTER COLUMN "identityChangedAt" SET DEFAULT now()`);
    await ds.query(`CREATE TABLE "migrations" (
      "id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    for (const M of migrations.filter((m) => new m().name !== NAME)) {
      const name = new M().name as string;
      await ds.query(
        `INSERT INTO "migrations" ("timestamp", "name") VALUES ($1, $2)`,
        [name.match(/(\d{13})$/)![1], name],
      );
    }
    // U and W never changed their name (identityChangedAt = signup time, or
    // within 5 s of it); V renamed two months after signup.
    await ds.query(`INSERT INTO users
        (fullname, user_id, username, email, password, tier, "createdAt", "identityChangedAt")
      VALUES ('U', 'U', 'u', 'u@example.com', 'x', 'free', '2026-01-10 08:00:00', '2026-01-10 08:00:00'),
             ('V', 'V', 'v', 'v@example.com', 'x', 'free', '2026-01-10 08:00:00', '2026-03-10 08:00:00'),
             ('W', 'W', 'w', 'w@example.com', 'x', 'free', '2026-01-10 08:00:00', '2026-01-10 08:00:03')`);
    await ds.query(`ALTER TABLE "users"
      ALTER COLUMN "identityChangedAt" SET NOT NULL`);
    tmpl = (
      await ds.query<{ id: number }[]>(
        `INSERT INTO task_template_entity (user_id, "taskTemplate_id", title, repeat_every, start_date)
         VALUES ('U', 'TMP-1', 'Daily', 'Day', '2026-11-01') RETURNING id`,
      )
    )[0].id;
    // a, b: the same template and date (b is the younger duplicate);
    // c: another date; d: a one-off task; e: soft-deleted, still dated.
    await ds.query(
      `INSERT INTO task_instance_entity
         (task_id, user_id, title, priority, status, due_date, "templateId", "createdAt", "deletedAt")
       VALUES ('a', 'U', 'Daily', 'Medium', 'Pending', '2026-12-01 23:59', $1, '2026-12-01 00:00', NULL),
              ('b', 'U', 'Daily', 'Medium', 'Pending', '2026-12-01 23:59', $1, '2026-12-01 00:05', NULL),
              ('c', 'U', 'Daily', 'Medium', 'Complete', '2026-12-02 23:59', $1, '2026-12-01 00:00', NULL),
              ('d', 'U', 'One-off', 'Low', 'Pending', '2026-12-01 10:00', NULL, '2026-12-01 00:00', NULL),
              ('e', 'U', 'Daily', 'Medium', 'Pending', '2026-12-03 23:59', $1, '2026-12-01 00:00', '2026-12-02 00:00')`,
      [tmpl],
    );
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('RO1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('RO2 backfill: generated instances get due_date::date; the younger duplicate and one-offs stay NULL', async () => {
    await ds.runMigrations();
    expect(await occurrences()).toEqual([
      { task_id: 'a', d: '2026-12-01' },
      { task_id: 'b', d: null },
      { task_id: 'c', d: '2026-12-02' },
      { task_id: 'd', d: null },
      { task_id: 'e', d: '2026-12-03' },
    ]);
    // Rehearsal check (RELEASES): generated instances left without a date.
    expect(
      (
        await ds.query(
          `SELECT count(*)::int AS n FROM task_instance_entity
            WHERE "templateId" IS NOT NULL AND "occurrenceDate" IS NULL`,
        )
      )[0].n,
    ).toBe(1);
    // No row deleted, no due date changed.
    expect(
      (
        await ds.query(
          `SELECT count(*)::int AS n FROM task_instance_entity
            WHERE to_char(due_date, 'HH24:MI') = '23:59'`,
        )
      )[0].n,
    ).toBe(4);
  });

  it('RO3 identityChangedAt: nullable, no default; unchanged accounts NULL', async () => {
    await ds.runMigrations();
    expect(await identityColumn()).toEqual({
      is_nullable: 'YES',
      column_default: null,
    });
    expect(await identity()).toEqual([
      { user_id: 'U', unset: true },
      { user_id: 'V', unset: false },
      { user_id: 'W', unset: true },
    ]);
  });

  it('RO4 the unique index: one row per (template, date); NULL dates are free', async () => {
    await ds.runMigrations();
    const insert = (id: string, d: string | null) =>
      ds.query(
        `INSERT INTO task_instance_entity
           (task_id, user_id, title, priority, status, "templateId", "occurrenceDate")
         VALUES ($1, 'U', 'Daily', 'Medium', 'Pending', $2, $3)
         ON CONFLICT ("templateId", "occurrenceDate")
           WHERE "occurrenceDate" IS NOT NULL DO NOTHING
         RETURNING task_id`,
        [id, tmpl, d],
      );
    expect(await insert('x1', '2026-12-01')).toHaveLength(0);
    // e is soft-deleted and still blocks its date.
    expect(await insert('x2', '2026-12-03')).toHaveLength(0);
    expect(await insert('x3', '2026-12-04')).toHaveLength(1);
    expect(await insert('x4', null)).toHaveLength(1);
    expect(await insert('x5', null)).toHaveLength(1);
  });

  it('RO5 up -> down -> up with data', async () => {
    await ds.runMigrations();
    await ds.query(`INSERT INTO users (fullname, user_id, username, email, password, tier)
      VALUES ('N', 'N', 'n', 'n@example.com', 'x', 'free')`);
    await ds.undoLastMigration();
    expect(await hasOccurrence()).toBe(false);
    expect(await identityColumn()).toEqual({
      is_nullable: 'NO',
      column_default: 'now()',
    });
    // NULL rows took createdAt; every row is kept.
    expect(
      (
        await ds.query(
          `SELECT count(*)::int AS n FROM users
            WHERE "identityChangedAt" = "createdAt"`,
        )
      )[0].n,
    ).toBe(3);
    expect(
      (await ds.query(`SELECT count(*)::int AS n FROM task_instance_entity`))[0]
        .n,
    ).toBe(5);

    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await hasOccurrence()).toBe(true);
    expect((await occurrences()).filter((r) => r.d !== null)).toHaveLength(3);
    expect(await identity()).toEqual([
      { user_id: 'N', unset: true },
      { user_id: 'U', unset: true },
      { user_id: 'V', unset: false },
      { user_id: 'W', unset: true },
    ]);
    expect(await drift()).toEqual([]);
  });
});
