/**
 * FEAT-04a SocialIdentities migration on production's shape (every
 * migration through the one before it): the schema the current entities
 * describe minus user_identities and users."hasPassword", with the earlier
 * migrations recorded as run. Exactly one migration runs, a second run does
 * nothing, synchronize finds no drift, every existing account gets
 * hasPassword = true and nothing else in users changes, both unique
 * constraints hold, the FK cascades, and up -> down -> up works. Uses its
 * own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { SocialIdentities1764830000000 } from '../src/migrations/1764830000000-SocialIdentities';

const DB = 'getitdone_test_social_identities_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'SocialIdentities1764830000000';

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

describe('SocialIdentities migration (FEAT-04a)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const tableExists = async () =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
          WHERE table_name = 'user_identities'`,
      )
    )[0].n === 1;
  const insert = (user: string, provider: string, subject: string) =>
    ds.query(
      `INSERT INTO user_identities (user_id, provider, subject) VALUES ($1, $2, $3)`,
      [user, provider, subject],
    );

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
    // Production today: neither the table nor the column.
    await ds.query('DROP TABLE "user_identities"');
    await ds.query('ALTER TABLE "users" DROP COLUMN "hasPassword"');
    await ds.query(`CREATE TABLE "migrations" (
      "id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    for (const M of migrations.filter((m) => new m().name !== NAME)) {
      const name = new M().name as string;
      await ds.query(
        `INSERT INTO "migrations" ("timestamp", "name") VALUES ($1, $2)`,
        [name.match(/(\d{13})$/)![1], name],
      );
    }
    await ds.query(`INSERT INTO users (fullname, user_id, username, email, password, tier)
      VALUES ('U', 'U', 'u', 'u@example.com', 'x', 'free'),
             ('V', 'V', 'v', 'v@example.com', 'x', 'free')`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('SI1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('SI2 existing accounts get hasPassword = true; nothing else changes', async () => {
    const before = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    const after: Record<string, unknown>[] = await ds.query(
      `SELECT * FROM users ORDER BY id`,
    );
    expect(after.map((r) => r.hasPassword)).toEqual([true, true]);
    expect(after.map(({ hasPassword: _, ...rest }) => rest)).toEqual(before);
  });

  it('SI3 one row per (provider, subject) and per (user, provider); cascades', async () => {
    await ds.runMigrations();
    await insert('U', 'google', 's1');
    await insert('U', 'discord', 'd1');
    await insert('V', 'google', 's2');
    await expect(insert('V', 'google', 's1')).rejects.toThrow(
      /UQ_user_identity_subject|UQ_user_identity_user_provider/,
    );
    await expect(insert('U', 'google', 's3')).rejects.toThrow(
      /UQ_user_identity_user_provider/,
    );
    await expect(insert('V', 'discord', 'd1')).rejects.toThrow(
      /UQ_user_identity_subject/,
    );
    await ds.query(`DELETE FROM users WHERE user_id = 'U'`);
    expect(await ds.query(`SELECT user_id FROM user_identities`)).toEqual([
      { user_id: 'V' },
    ]);
  });

  it('SI4 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    const runner = ds.createQueryRunner();
    try {
      await new SocialIdentities1764830000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
