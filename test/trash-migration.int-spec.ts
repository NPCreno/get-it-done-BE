/**
 * FEAT-21a Trash migration on production's shape (every earlier migration):
 * the schema the current entities describe minus trash_items and the three
 * trash_id columns, with the earlier migrations recorded as run. Exactly one
 * migration runs, a second run does nothing, synchronize finds no drift, no
 * existing row changes, the CHECKs hold, the refs cascade, and
 * up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { Trash1764900000000 } from '../src/migrations/1764900000000-Trash';

const DB = 'getitdone_test_trash_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'Trash1764900000000';
const TABLES = [
  'task_instance_entity',
  'task_template_entity',
  'project_entity',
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

describe('Trash migration (FEAT-21a)', () => {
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
          WHERE table_name = 'trash_items'`,
      )
    )[0].n === 1;
  const trashColumns = async () =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE column_name = 'trash_id' AND table_name = ANY($1)`,
        [TABLES],
      )
    )[0].n;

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
    // Production today: no trash table, no trash_id columns.
    await ds.query('DROP TABLE "trash_items"');
    for (const t of TABLES)
      await ds.query(`ALTER TABLE "${t}" DROP COLUMN "trash_id"`);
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
      VALUES ('U', 'U', 'u', 'u@example.com', 'x', 'free')`);
    await ds.query(`INSERT INTO project_entity (project_id, title, user_id)
      VALUES ('P', 'Home', 'U')`);
    await ds.query(`INSERT INTO task_instance_entity
        (task_id, title, priority, status, user_id, project_id, "deletedAt")
      VALUES ('T1', 'Live', 'Low', 'Pending', 'U', 'P', NULL),
             ('T2', 'Old delete', 'Low', 'Pending', 'U', NULL, now())`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('TM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('TM2 no row changes; CHECKs hold; refs cascade', async () => {
    const before = await ds.query(
      `SELECT task_id, "deletedAt" FROM task_instance_entity ORDER BY task_id`,
    );
    await ds.runMigrations();
    expect(
      await ds.query(
        `SELECT task_id, "deletedAt" FROM task_instance_entity ORDER BY task_id`,
      ),
    ).toEqual(before);
    expect(
      await ds.query(
        `SELECT count(*)::int AS n FROM task_instance_entity WHERE trash_id IS NOT NULL`,
      ),
    ).toEqual([{ n: 0 }]);
    const add = (kind: string, cols: string, vals: string) =>
      ds.query(
        `INSERT INTO trash_items (user_id, kind, title, ${cols}) VALUES ('U', '${kind}', 'x', ${vals})`,
      );
    await add('task', 'task_id', `'T1'`);
    await add('project', 'project_id', `'P'`);
    await expect(add('board', 'task_id', `'T1'`)).rejects.toThrow(
      /CHK_trash_kind/,
    );
    await expect(add('task', 'project_id', `'P'`)).rejects.toThrow(
      /CHK_trash_ref/,
    );
    await expect(
      add('task', 'task_id, project_id', `'T1', 'P'`),
    ).rejects.toThrow(/CHK_trash_ref/);
    // Hard-deleting the project removes its task, and both trash rows go.
    await ds.query(`DELETE FROM project_entity WHERE project_id = 'P'`);
    expect(await ds.query(`SELECT kind FROM trash_items`)).toEqual([]);
  });

  it('TM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect(await trashColumns()).toBe(0);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    expect(await trashColumns()).toBe(3);
    const runner = ds.createQueryRunner();
    try {
      await new Trash1764900000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
