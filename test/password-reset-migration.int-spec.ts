/**
 * FEAT-02a PasswordResetTokens migration on production's shape (every
 * migration through RecoveryCodes): the schema the current entities describe
 * minus the password_reset_tokens table, with the earlier migrations
 * recorded as run. Exactly one migration runs, a second run does nothing,
 * synchronize finds no drift, no user row changes, the hash is unique, the
 * FK cascades, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { PasswordResetTokens1764400000000 } from '../src/migrations/1764400000000-PasswordResetTokens';

const DB = 'getitdone_test_password_reset_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'PasswordResetTokens1764400000000';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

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

describe('PasswordResetTokens migration (FEAT-02a)', () => {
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
          WHERE table_name = 'password_reset_tokens'`,
      )
    )[0].n === 1;
  const insert = (user: string, hash: string) =>
    ds.query(
      `INSERT INTO password_reset_tokens (user_id, "tokenHash", "expiresAt")
       VALUES ($1, $2, now() + interval '30 minutes')`,
      [user, hash],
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
    // Production today: no password_reset_tokens table.
    await ds.query('DROP TABLE "password_reset_tokens"');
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

  it('PM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    // The slice is every migration up to and including this one: none newer,
    // none older left out (later migrations, like Boards, sit after it).
    const stamp = (M: (typeof all)[number]) =>
      Number((new M().name as string).match(/(\d{13})$/)![1]);
    const mine = stamp(migrations[migrations.length - 1]);
    expect(migrations).toHaveLength(all.filter((M) => stamp(M) <= mine).length);
    expect(all.filter((M) => stamp(M) > mine)).toHaveLength(
      all.length - migrations.length,
    );
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('PM2 columns, defaults, unique hash, index; cascades with the user; users unchanged', async () => {
    const usersBefore = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    expect(await ds.query(`SELECT * FROM users ORDER BY id`)).toEqual(
      usersBefore,
    );
    expect(
      await ds.query(
        `SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_name = 'password_reset_tokens' ORDER BY ordinal_position`,
      ),
    ).toEqual([
      {
        column_name: 'id',
        data_type: 'uuid',
        character_maximum_length: null,
        is_nullable: 'NO',
        column_default: 'gen_random_uuid()',
      },
      {
        column_name: 'user_id',
        data_type: 'character varying',
        character_maximum_length: null,
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'tokenHash',
        data_type: 'character',
        character_maximum_length: 64,
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'expiresAt',
        data_type: 'timestamp with time zone',
        character_maximum_length: null,
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'usedAt',
        data_type: 'timestamp with time zone',
        character_maximum_length: null,
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'createdAt',
        data_type: 'timestamp with time zone',
        character_maximum_length: null,
        is_nullable: 'NO',
        column_default: 'now()',
      },
    ]);
    expect(
      (
        await ds.query(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'IDX_password_reset_token_user_created'`,
        )
      )[0].indexdef,
    ).toContain('(user_id, "createdAt")');
    await insert('U', HASH_A);
    await insert('V', HASH_B);
    await expect(insert('V', HASH_A)).rejects.toThrow(
      /UQ_password_reset_token_hash/,
    );
    await ds.query(`DELETE FROM users WHERE user_id = 'U'`);
    expect(
      await ds.query(
        `SELECT user_id FROM password_reset_tokens ORDER BY user_id`,
      ),
    ).toEqual([{ user_id: 'V' }]);
  });

  it('PM3 up -> down -> up; up() twice is safe', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    await insert('V', HASH_A);
    const runner = ds.createQueryRunner();
    try {
      await new PasswordResetTokens1764400000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(
      (
        await ds.query(`SELECT count(*)::int AS n FROM password_reset_tokens`)
      )[0].n,
    ).toBe(1);
    expect(await drift()).toEqual([]);
  });
});
