/**
 * FEAT-06 Feedback migration on production's shape (every earlier
 * migration): the schema the current entities describe minus the feedback
 * table, with the earlier migrations recorded as run. Exactly one migration
 * runs, a second run does nothing, synchronize finds no drift, the category
 * CHECK holds, the FK cascades, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { Feedback1764860000000 } from '../src/migrations/1764860000000-Feedback';

const DB = 'getitdone_test_feedback_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'Feedback1764860000000';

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

describe('Feedback migration (FEAT-06)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  // ANL-01's later migration adds feedback."readAt": not this migration's drift.
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries
      .map((q) => q.query)
      .filter((q) => !q.includes('"readAt"'));
  const tableExists = async () =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
          WHERE table_name = 'feedback'`,
      )
    )[0].n === 1;
  const insert = (user: string, category: string) =>
    ds.query(
      `INSERT INTO feedback (user_id, category, message) VALUES ($1, $2, 'hello')`,
      [user, category],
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
    // Production today: no feedback table.
    await ds.query('DROP TABLE "feedback"');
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

  it('FM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('FM2 no user row changes; category CHECK; cascades with the user', async () => {
    const before = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    expect(await ds.query(`SELECT * FROM users ORDER BY id`)).toEqual(before);
    await insert('U', 'bug');
    await insert('V', 'idea');
    await insert('V', 'other');
    await expect(insert('V', 'praise')).rejects.toThrow(
      /CHK_feedback_category/,
    );
    await ds.query(`DELETE FROM users WHERE user_id = 'U'`);
    expect(
      await ds.query(`SELECT user_id FROM feedback ORDER BY category`),
    ).toEqual([{ user_id: 'V' }, { user_id: 'V' }]);
  });

  it('FM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    const runner = ds.createQueryRunner();
    try {
      await new Feedback1764860000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
