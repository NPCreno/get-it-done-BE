/**
 * R3a R3ProjectProgressFocus migration on production's shape (every migration
 * through AppTheme): the schema the current entities describe minus the R3a
 * columns, indexes and table, with the earlier migrations recorded as run and
 * real-looking data. Exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, the backfill touches Complete rows only, and
 * up -> down -> up works with data. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { R3ProjectProgressFocus1763900000000 } from '../src/migrations/1763900000000-R3ProjectProgressFocus';

const DB = 'getitdone_test_project_progress_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'R3ProjectProgressFocus1763900000000';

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

describe('R3ProjectProgressFocus migration (R3a)', () => {
  let ds: DataSource;
  const all = allMigrations();
  const migrations = all.slice(
    0,
    all.findIndex((M) => new M().name === NAME) + 1,
  );
  const drift = async () =>
    (await ds.driver.createSchemaBuilder().log()).upQueries.map((q) => q.query);
  const cols = async (table: string, names: string[]) =>
    await ds.query<Record<string, string | null>[]>(
      `SELECT column_name, data_type, is_nullable, column_default,
              character_maximum_length
         FROM information_schema.columns
        WHERE table_name = $1 AND column_name = ANY($2)
        ORDER BY column_name`,
      [table, names],
    );
  const tableExists = async () =>
    (
      await ds.query(
        `SELECT to_regclass('public.focus_session_entity') IS NOT NULL AS ok`,
      )
    )[0].ok as boolean;
  const completed = async () =>
    await ds.query<{ task_id: string; completedAt: Date | null }[]>(
      `SELECT task_id, "completedAt" FROM task_instance_entity ORDER BY task_id`,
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
    // Production today: none of the R3a schema.
    await ds.query('DROP TABLE "focus_session_entity"');
    await ds.query('DROP INDEX "IDX_task_project_completed"');
    await ds.query(
      'ALTER TABLE "task_instance_entity" DROP COLUMN "completedAt"',
    );
    await ds.query('DROP INDEX "IDX_project_user_status"');
    await ds.query(
      'ALTER TABLE "project_entity" DROP CONSTRAINT "CHK_project_status"',
    );
    await ds.query(
      'ALTER TABLE "project_entity" DROP COLUMN "status", DROP COLUMN "finishedAt"',
    );
    await ds.query(`CREATE TABLE "migrations" (
      "id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    for (const M of migrations.filter((m) => new m().name !== NAME)) {
      const name = new M().name as string;
      await ds.query(
        `INSERT INTO "migrations" ("timestamp", "name") VALUES ($1, $2)`,
        [name.match(/(\d{13})$/)![1], name],
      );
    }
    // Existing data: one user, two projects, a Complete, a Pending and an
    // Overdue task. updatedAt is a UTC wall time without zone.
    await ds.query(`INSERT INTO users (fullname, user_id, username, email, password, tier)
      VALUES ('U', 'U', 'u', 'u@example.com', 'x', 'free')`);
    await ds.query(`INSERT INTO project_entity (project_id, user_id, title)
      VALUES ('P1', 'U', 'One'), ('P2', 'U', 'Two')`);
    await ds.query(`INSERT INTO task_instance_entity
        (task_id, user_id, project_id, title, priority, status, "updatedAt")
      VALUES ('T1', 'U', 'P1', 'done', 'Low', 'Complete', '2026-11-20 10:40:00'),
             ('T2', 'U', 'P1', 'open', 'Low', 'Pending', '2026-11-21 08:00:00'),
             ('T3', 'U', NULL, 'late', 'Low', 'Overdue', '2026-11-22 08:00:00')`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('RM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('RM2 columns, every project active, backfill on Complete rows only', async () => {
    await ds.runMigrations();
    expect(await cols('project_entity', ['status', 'finishedAt'])).toEqual([
      {
        column_name: 'finishedAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'YES',
        column_default: null,
        character_maximum_length: null,
      },
      {
        column_name: 'status',
        data_type: 'character varying',
        is_nullable: 'NO',
        column_default: "'active'::character varying",
        character_maximum_length: 16,
      },
    ]);
    expect(
      await ds.query(
        `SELECT project_id, status, "finishedAt" FROM project_entity ORDER BY project_id`,
      ),
    ).toEqual([
      { project_id: 'P1', status: 'active', finishedAt: null },
      { project_id: 'P2', status: 'active', finishedAt: null },
    ]);
    const rows = await completed();
    expect(rows.map((r) => r.task_id)).toEqual(['T1', 'T2', 'T3']);
    expect(rows[0].completedAt?.toISOString()).toBe('2026-11-20T10:40:00.000Z');
    expect(rows[1].completedAt).toBeNull();
    expect(rows[2].completedAt).toBeNull();
    expect(await tableExists()).toBe(true);
  });

  it('RM3 constraints: status CHECK, minutes CHECK, idempotency key, FKs', async () => {
    await ds.runMigrations();
    await expect(
      ds.query(
        `UPDATE project_entity SET status = 'paused' WHERE project_id = 'P1'`,
      ),
    ).rejects.toThrow(/CHK_project_status/);
    const insert = (client: string, minutes: number, task: string | null) =>
      ds.query(
        `INSERT INTO focus_session_entity
           (user_id, client_id, task_id, project_id, started_at, ended_at, minutes)
         VALUES ('U', $1, $2, 'P1', now() - interval '25 minutes', now(), $3)
         RETURNING id`,
        [client, task, minutes],
      );
    const c1 = '11111111-1111-4111-8111-111111111111';
    const [row] = (await insert(c1, 25, 'T1')) as { id: string }[];
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    await expect(insert(c1, 25, 'T1')).rejects.toThrow(
      /UQ_focus_session_client/,
    );
    await expect(
      insert('22222222-2222-4222-8222-222222222222', 0, null),
    ).rejects.toThrow(/CHK_focus_session_minutes/);
    await expect(
      insert('33333333-3333-4333-8333-333333333333', 181, null),
    ).rejects.toThrow(/CHK_focus_session_minutes/);
    // Task and project rows removed: the session stays, links go NULL.
    await ds.query(`DELETE FROM task_instance_entity WHERE task_id = 'T1'`);
    await ds.query(`DELETE FROM task_instance_entity WHERE project_id = 'P1'`);
    await ds.query(`DELETE FROM project_entity WHERE project_id = 'P1'`);
    expect(
      await ds.query(`SELECT task_id, project_id FROM focus_session_entity`),
    ).toEqual([{ task_id: null, project_id: null }]);
    // The user goes: their sessions go too.
    await ds.query(`DELETE FROM users WHERE user_id = 'U'`);
    expect(
      (await ds.query(`SELECT count(*)::int AS n FROM focus_session_entity`))[0]
        .n,
    ).toBe(0);
  });

  it('RM4 up -> down -> up with data', async () => {
    await ds.runMigrations();
    await ds.query(
      `UPDATE project_entity SET status = 'finished', "finishedAt" = now() WHERE project_id = 'P2'`,
    );
    await ds.query(`INSERT INTO focus_session_entity
        (user_id, client_id, started_at, ended_at, minutes)
      VALUES ('U', '44444444-4444-4444-8444-444444444444', now() - interval '25 minutes', now(), 25)`);
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect(await cols('project_entity', ['status', 'finishedAt'])).toEqual([]);
    expect(await cols('task_instance_entity', ['completedAt'])).toEqual([]);
    expect(
      (await ds.query('SELECT count(*)::int AS n FROM task_instance_entity'))[0]
        .n,
    ).toBe(3);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    // Status comes back as the default; the backfill runs again.
    expect(
      (await ds.query(`SELECT DISTINCT status FROM project_entity`)).map(
        (r: { status: string }) => r.status,
      ),
    ).toEqual(['active']);
    expect((await completed())[0].completedAt?.toISOString()).toBe(
      '2026-11-20T10:40:00.000Z',
    );
    expect(await drift()).toEqual([]);
  });

  it('RM5 up() twice is safe and keeps values', async () => {
    await ds.runMigrations();
    await ds.query(
      `UPDATE project_entity SET status = 'archived' WHERE project_id = 'P1'`,
    );
    await ds.query(
      `UPDATE task_instance_entity SET "completedAt" = '2026-11-25T00:00:00Z' WHERE task_id = 'T1'`,
    );
    const runner = ds.createQueryRunner();
    try {
      await new R3ProjectProgressFocus1763900000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(
      (
        await ds.query(
          `SELECT status FROM project_entity WHERE project_id = 'P1'`,
        )
      )[0].status,
    ).toBe('archived');
    expect((await completed())[0].completedAt?.toISOString()).toBe(
      '2026-11-25T00:00:00.000Z',
    );
  });
});
