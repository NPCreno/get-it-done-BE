/**
 * FEAT-29 TaskComments migration on production's shape (every earlier migration
 * recorded as run): exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, existing rows keep their values, the
 * constraints and cascades hold, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { TaskComments1765700000000 } from '../src/migrations/1765700000000-TaskComments';

const DB = 'getitdone_test_task_comments_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const TABLES = ['task_activity', 'task_comment_reads', 'task_comments'];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'TaskComments1765700000000';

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

describe('TaskComments migration (FEAT-29)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries
      .map((q) => q.query)
      // A later table that refers to comments (FEAT-31) isn't there yet.
      .filter((sql) => !sql.includes('task_file'));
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
    // Production today: no comments, and the notification kinds without them.
    await ds.query(`DROP TABLE "task_files"`);
    for (const t of TABLES) await ds.query(`DROP TABLE "${t}"`);
    await ds.query(`ALTER TABLE "users" DROP COLUMN "commentFilter"`);
    const kinds: { v: string }[] = await ds.query(
      `SELECT unnest(enum_range(NULL::notifications_type_enum))::text AS v`,
    );
    const old = kinds
      .filter(({ v }) => v !== 'comment' && v !== 'mention')
      .map(({ v }) => `'${v}'`);
    await ds.query(`ALTER TYPE notifications_type_enum RENAME TO old_kinds`);
    await ds.query(
      `CREATE TYPE notifications_type_enum AS ENUM (${old.join()})`,
    );
    await ds.query(`ALTER TABLE notifications ALTER COLUMN type TYPE
      notifications_type_enum USING type::text::notifications_type_enum`);
    await ds.query(`DROP TYPE old_kinds`);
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

  it('TCM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('TCM2 tasks are untouched; one target per row; cascades', async () => {
    const sql = `SELECT * FROM task_instance_entity ORDER BY task_id`;
    const before = await ds.query(sql);
    await ds.runMigrations();
    expect(await ds.query(sql)).toEqual(before);
    const add = (user: string, task: string | null) =>
      ds.query(
        `INSERT INTO task_comments (user_id, task_id, body) VALUES ($1, $2, 'hi')`,
        [user, task],
      );
    await add('U', 'T1');
    await add('V', 'T1');
    await add('U', 'T2');
    await expect(add('U', null)).rejects.toThrow(/CHK_task_comment_target/);
    await ds.query(`INSERT INTO task_activity (user_id, task_id, kind)
      VALUES ('V', 'T1', 'title')`);
    await ds.query(`INSERT INTO task_comment_reads (user_id, task_id, last_read_at)
      VALUES ('V', 'T1', now())`);
    await ds.query(`DELETE FROM users WHERE user_id = 'V'`);
    const n = async (t: string) =>
      (await ds.query(`SELECT count(*)::int AS n FROM "${t}"`))[0].n;
    expect(await n('task_comments')).toBe(2);
    expect(await n('task_comment_reads')).toBe(0);
    // What a person did stays in the task's history, without their name.
    expect(await ds.query(`SELECT user_id FROM task_activity`)).toEqual([
      { user_id: null },
    ]);
    await ds.query(`DELETE FROM task_instance_entity`);
    for (const t of TABLES) expect(await n(t)).toBe(0);
  });

  it('TCM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    for (const t of TABLES) expect(await has(t)).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    const runner = ds.createQueryRunner();
    try {
      await new TaskComments1765700000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
