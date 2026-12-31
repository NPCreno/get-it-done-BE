/**
 * FEAT-26 Tags migration on production's shape (every earlier migration
 * recorded as run): exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, existing rows keep their values, the
 * constraints and cascades hold, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { Tags1765400000000 } from '../src/migrations/1765400000000-Tags';

const DB = 'getitdone_test_tags_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'Tags1765400000000';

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

describe('Tags migration (FEAT-26)', () => {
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
    // Production today: no tags.
    await ds.query('DROP TABLE "tag_filters", "task_tags", "tags"');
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

  it('TGM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('TGM2 tasks are untouched; one target per tag; no duplicates; cascades', async () => {
    const sql = `SELECT * FROM task_instance_entity ORDER BY task_id`;
    const before = await ds.query(sql);
    await ds.runMigrations();
    expect(await ds.query(sql)).toEqual(before);
    const [{ id }] = await ds.query(`INSERT INTO task_template_entity
        ("taskTemplate_id", user_id, title, repeat_every, start_date)
      VALUES ('TMP', 'U', 'daily', 'Day', now()) RETURNING id`);
    const tag = async (user: string, name: string): Promise<string> =>
      (
        await ds.query(
          `INSERT INTO tags (user_id, name, name_key, color)
           VALUES ($1, $2::varchar, lower($2::varchar), 'red') RETURNING id`,
          [user, name],
        )
      )[0].id;
    const mine = await tag('U', 'Home');
    const other = await tag('U', 'errand');
    const theirs = await tag('V', 'home');
    await expect(tag('U', 'HOME')).rejects.toThrow(/UQ_tag_user_name/);
    const add = (
      user: string,
      t: string,
      task: string | null,
      tpl: number | null,
    ) =>
      ds.query(
        `INSERT INTO task_tags (user_id, tag_id, task_id, template_id)
         VALUES ($1, $2, $3, $4)`,
        [user, t, task, tpl],
      );
    await add('U', mine, 'T1', null);
    await add('U', other, 'T1', null);
    await add('U', mine, 'T2', null);
    await add('U', mine, null, id);
    await add('V', theirs, 'T1', null);
    await expect(add('U', mine, 'T1', null)).rejects.toThrow(
      /UQ_task_tag_task/,
    );
    await expect(add('U', mine, null, id)).rejects.toThrow(
      /UQ_task_tag_template/,
    );
    await expect(add('U', mine, null, null)).rejects.toThrow(
      /CHK_task_tag_target/,
    );
    await ds.query(
      `INSERT INTO tag_filters (user_id, list_key, project_id, tags)
       VALUES ('U', 'today', NULL, $1::uuid[]), ('U', 'project:P:up-next', 'P', $1::uuid[])`,
      [[mine]],
    );
    const count = async (table: string) =>
      (await ds.query(`SELECT count(*)::int AS n FROM ${table}`))[0].n;
    await ds.query(`DELETE FROM users WHERE user_id = 'V'`);
    expect(await count('tags')).toBe(2);
    expect(await count('task_tags')).toBe(4);
    await ds.query(`DELETE FROM task_instance_entity WHERE task_id = 'T1'`);
    expect(await count('task_tags')).toBe(2);
    await ds.query(`DELETE FROM task_template_entity`);
    expect(await count('task_tags')).toBe(1);
    await ds.query(`DELETE FROM tags WHERE id = $1`, [mine]);
    expect(await count('task_tags')).toBe(0);
    await ds.query(`DELETE FROM task_instance_entity`);
    await ds.query(`DELETE FROM project_entity`);
    expect(await count('tag_filters')).toBe(1);
  });

  it('TGM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await has('tags')).toBe(false);
    expect(await has('task_tags')).toBe(false);
    expect(await has('tag_filters')).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    const runner = ds.createQueryRunner();
    try {
      await new Tags1765400000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(await drift()).toEqual([]);
  });
});
