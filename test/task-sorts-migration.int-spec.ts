/**
 * FEAT-23a TaskSorts migration on production's shape (every earlier migration
 * recorded as run): exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, existing rows keep their values, the
 * constraints and cascades hold, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { TaskSorts1765200000000 } from '../src/migrations/1765200000000-TaskSorts';

const DB = 'getitdone_test_task_sorts_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'TaskSorts1765200000000';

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

describe('TaskSorts migration (FEAT-23a)', () => {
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
    // Production today: no sorts.
    await ds.query('DROP TABLE "manual_rank", "sort_prefs"');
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

  it('SOM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('SOM2 tasks are untouched; one row per list and task; cascades', async () => {
    const sql = `SELECT * FROM task_instance_entity ORDER BY task_id`;
    const before = await ds.query(sql);
    await ds.runMigrations();
    expect(await ds.query(sql)).toEqual(before);
    const pref = (user: string, list: string, project: string | null) =>
      ds.query(
        `INSERT INTO sort_prefs (user_id, list_key, project_id, field, dir)
         VALUES ($1, $2, $3, 'due', 'asc')`,
        [user, list, project],
      );
    const rank = (user: string, task: string, key: string) =>
      ds.query(
        `INSERT INTO manual_rank (user_id, list_key, task_id, rank) VALUES ($1, 'today', $2, $3)`,
        [user, task, key],
      );
    await pref('U', 'today', null);
    await pref('U', 'project:P:up-next', 'P');
    await pref('V', 'today', null);
    await expect(pref('U', 'today', null)).rejects.toThrow(/PK_sort_prefs/);
    // Byte order, as the keys need: upper case before lower case.
    await rank('U', 'T1', 'a');
    await rank('U', 'T2', 'Z');
    await rank('V', 'T1', 'a');
    await expect(rank('U', 'T1', 'b')).rejects.toThrow(/PK_manual_rank/);
    expect(
      await ds.query(
        `SELECT task_id FROM manual_rank WHERE user_id = 'U' ORDER BY rank`,
      ),
    ).toEqual([{ task_id: 'T2' }, { task_id: 'T1' }]);
    const count = async (table: string) =>
      (await ds.query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;
    await ds.query(`DELETE FROM users WHERE user_id = 'V'`);
    expect([await count('sort_prefs'), await count('manual_rank')]).toEqual([
      2, 2,
    ]);
    await ds.query(`DELETE FROM task_instance_entity WHERE task_id = 'T1'`);
    expect(await count('manual_rank')).toBe(1);
    await ds.query(`DELETE FROM task_instance_entity`);
    await ds.query(`DELETE FROM project_entity`);
    expect(await count('sort_prefs')).toBe(1);
  });

  it('SOM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await has('sort_prefs')).toBe(false);
    expect(await has('manual_rank')).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    const runner = ds.createQueryRunner();
    try {
      await new TaskSorts1765200000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
