/**
 * FEAT-32 TaskLinks migration on production's shape (every earlier migration
 * recorded as run): exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, existing rows keep their values, the
 * constraints and cascades hold, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { TaskLinks1765900000000 } from '../src/migrations/1765900000000-TaskLinks';

const DB = 'getitdone_test_task_links_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'TaskLinks1765900000000';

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

describe('TaskLinks migration (FEAT-32)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const has = async (table: string) =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
          WHERE table_name = $1`,
        [table],
      )
    )[0].n > 0;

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
    // Production today: no links.
    await ds.query(`DROP TABLE "task_links"`);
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
    await ds.query(`INSERT INTO project_entity (project_id, user_id, title)
      VALUES ('P', 'U', 'Board')`);
    await ds.query(`INSERT INTO task_instance_entity
        (task_id, title, priority, status, user_id, project_id)
      VALUES ('T1', 'one', 'Low', 'Pending', 'U', 'P'),
             ('T2', 'two', 'Low', 'Pending', 'U', 'P')`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('TLM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('TLM2 tasks are untouched; one link per pair; cascades', async () => {
    const sql = `SELECT * FROM task_instance_entity ORDER BY task_id`;
    const before = await ds.query(sql);
    await ds.runMigrations();
    expect(await ds.query(sql)).toEqual(before);
    const add = (before: string, after: string, by: string) =>
      ds.query(
        `INSERT INTO task_links (before_id, after_id, created_by) VALUES ($1, $2, $3)`,
        [before, after, by],
      );
    await add('T1', 'T2', 'V');
    await expect(add('T1', 'T2', 'U')).rejects.toThrow(/UQ_task_link_pair/);
    await expect(add('T1', 'T1', 'U')).rejects.toThrow(/CHK_task_link_self/);
    await ds.query(`DELETE FROM users WHERE user_id = 'V'`);
    expect(await ds.query(`SELECT created_by FROM task_links`)).toEqual([
      { created_by: null },
    ]);
    await ds.query(`DELETE FROM task_instance_entity WHERE task_id = 'T2'`);
    expect(await ds.query(`SELECT 1 FROM task_links`)).toEqual([]);
  });

  it('TLM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await has('task_links')).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    const runner = ds.createQueryRunner();
    try {
      await new TaskLinks1765900000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
