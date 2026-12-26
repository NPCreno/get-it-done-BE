/**
 * ANL-01 Analytics migration on production's shape (every earlier
 * migration): exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, signupMethod is backfilled (provider-made or
 * identity within 60 s = that provider, else email), nothing else in users
 * changes, the count CHECK holds, and up -> down -> up works.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { Analytics1765000000000 } from '../src/migrations/1765000000000-Analytics';

const DB = 'getitdone_test_analytics_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'Analytics1765000000000';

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

describe('Analytics migration (ANL-01)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const tables = async () =>
    (
      await ds.query(
        `SELECT table_name AS t FROM information_schema.tables
          WHERE table_name IN ('daily_stats', 'daily_counters', 'job_runs')
          ORDER BY 1`,
      )
    ).map((r: { t: string }) => r.t);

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
    // Production today: none of what ANL-01 adds.
    await ds.query('DROP TABLE "daily_stats"');
    await ds.query('DROP TABLE "daily_counters"');
    await ds.query('DROP TABLE "job_runs"');
    await ds.query('ALTER TABLE "feedback" DROP COLUMN "readAt"');
    await ds.query(`ALTER TABLE "users" DROP COLUMN "signupMethod",
      DROP COLUMN "signupRef", DROP COLUMN "signupCampaign",
      DROP COLUMN "lastActiveOn"`);
    await ds.query(`CREATE TABLE "migrations" (
      "id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    for (const M of migrations.filter((m) => new m().name !== NAME)) {
      const name = new M().name as string;
      await ds.query(
        `INSERT INTO "migrations" ("timestamp", "name") VALUES ($1, $2)`,
        [name.match(/(\d{13})$/)![1], name],
      );
    }
    await ds.query(`INSERT INTO users
        (fullname, user_id, username, email, password, tier, "createdAt", "hasPassword")
      VALUES ('E', 'E', 'e', 'e@example.com', 'x', 'free', '2026-12-01 10:00:00', true),
             ('G', 'G', 'g', 'g@example.com', 'x', 'free', '2026-12-01 10:00:00', false),
             ('D', 'D', 'd', 'd@example.com', 'x', 'free', '2026-12-01 10:00:00', true),
             ('L', 'L', 'l', 'l@example.com', 'x', 'free', '2026-12-01 10:00:00', true)`);
    await ds.query(`INSERT INTO user_identities (user_id, provider, subject, "createdAt")
      VALUES ('G', 'google', 'g1', '2026-12-01 10:00:01+00'),
             ('D', 'discord', 'd1', '2026-12-01 10:00:30+00'),
             ('L', 'google', 'l1', '2026-12-03 09:00:00+00')`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('AM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('AM2 backfills signupMethod only; count CHECK holds', async () => {
    const before = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    const after: Record<string, unknown>[] = await ds.query(
      `SELECT * FROM users ORDER BY id`,
    );
    expect(
      after.map(
        ({
          signupMethod,
          signupRef,
          signupCampaign,
          lastActiveOn,
          ...rest
        }) => {
          expect(signupRef).toBeNull();
          expect(signupCampaign).toBeNull();
          expect(lastActiveOn).toBeNull();
          return rest;
        },
      ),
    ).toEqual(before);
    expect(
      await ds.query(
        `SELECT user_id, "signupMethod" FROM users ORDER BY user_id`,
      ),
    ).toEqual([
      { user_id: 'D', signupMethod: 'discord' },
      { user_id: 'E', signupMethod: 'email' },
      { user_id: 'G', signupMethod: 'google' },
      // Connected two days after signing up: still an email signup.
      { user_id: 'L', signupMethod: 'email' },
    ]);
    await expect(
      ds.query(
        `INSERT INTO daily_counters (day, event, count) VALUES ('2026-12-01', 'search', -1)`,
      ),
    ).rejects.toThrow(/CHK_daily_counters_count/);
  });

  it('AM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tables()).toEqual([]);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tables()).toEqual([
      'daily_counters',
      'daily_stats',
      'job_runs',
    ]);
    const runner = ds.createQueryRunner();
    try {
      await new Analytics1765000000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
