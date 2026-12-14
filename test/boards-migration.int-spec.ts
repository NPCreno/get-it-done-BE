/**
 * FEAT-15a / FEAT-16e Boards migration on production's shape (every
 * migration through PasswordResetTokens): the schema the current entities
 * describe minus task position, board_filters and users.dashboardMode, with
 * the earlier migrations recorded as run. Exactly one migration runs, a
 * second run does nothing, synchronize finds no drift, existing rows keep
 * their values (position and dashboardMode null), position sorts in byte
 * order, board_filters cascades, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { Boards1764500000000 } from '../src/migrations/1764500000000-Boards';

const DB = 'getitdone_test_boards_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'Boards1764500000000';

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

describe('Boards migration (FEAT-15a, FEAT-16e)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const has = async (table: string, column?: string) =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_name = $1 AND ($2::text IS NULL OR column_name = $2)`,
        [table, column ?? null],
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
    // Production today: none of the three.
    await ds.query('DROP TABLE "board_filters"');
    await ds.query('DROP INDEX "IDX_task_project_position"');
    await ds.query('ALTER TABLE "task_instance_entity" DROP COLUMN "position"');
    await ds.query('ALTER TABLE "users" DROP COLUMN "dashboardMode"');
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

  it('BM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('BM2 existing rows keep their values; position is byte ordered; filters cascade', async () => {
    const tasksBefore = await ds.query(
      `SELECT * FROM task_instance_entity ORDER BY task_id`,
    );
    const usersBefore = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    expect(
      await ds.query(`SELECT * FROM task_instance_entity ORDER BY task_id`),
    ).toEqual(tasksBefore.map((t: object) => ({ ...t, position: null })));
    expect(await ds.query(`SELECT * FROM users ORDER BY id`)).toEqual(
      usersBefore.map((u: object) => ({ ...u, dashboardMode: null })),
    );
    // 'Z' < 'a' in byte order (not in en_US)
    await ds.query(
      `UPDATE task_instance_entity SET position = 'a' WHERE task_id = 'T1'`,
    );
    await ds.query(
      `UPDATE task_instance_entity SET position = 'Z' WHERE task_id = 'T2'`,
    );
    expect(
      await ds.query(
        `SELECT task_id FROM task_instance_entity ORDER BY position`,
      ),
    ).toEqual([{ task_id: 'T2' }, { task_id: 'T1' }]);

    await ds.query(`INSERT INTO board_filters (user_id, project_id, filters)
      VALUES ('U', 'P', '{"q":"x"}'), ('V', 'P', '{}')`);
    expect(
      (await ds.query(`SELECT sort FROM board_filters WHERE user_id = 'U'`))[0]
        .sort,
    ).toBe('manual');
    await expect(
      ds.query(
        `INSERT INTO board_filters (user_id, project_id, filters) VALUES ('U', 'P', '{}')`,
      ),
    ).rejects.toThrow(/PK_board_filters/);
    await ds.query(`DELETE FROM users WHERE user_id = 'V'`);
    expect(await ds.query(`SELECT user_id FROM board_filters`)).toEqual([
      { user_id: 'U' },
    ]);
    await ds.query(`DELETE FROM project_entity WHERE project_id = 'P'`);
    expect(await ds.query(`SELECT user_id FROM board_filters`)).toEqual([]);
  });

  it('BM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await has('board_filters')).toBe(false);
    expect(await has('task_instance_entity', 'position')).toBe(false);
    expect(await has('users', 'dashboardMode')).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await has('board_filters')).toBe(true);
    const runner = ds.createQueryRunner();
    try {
      await new Boards1764500000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
