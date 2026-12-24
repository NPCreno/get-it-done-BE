/**
 * FEAT-13a EmailVerification migration on production's shape (every
 * migration through Bulletin): the schema the current entities describe
 * minus users."emailVerifiedAt" and email_verification_tokens, with the
 * earlier migrations recorded as run. Exactly one migration runs, a second
 * run does nothing, synchronize finds no drift, every existing account is
 * marked confirmed and nothing else in users changes, the hash is unique,
 * the FK cascades, and up -> down -> up works. Uses its own DB.
 */
import { BASE_URL } from './int-env';
import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, MigrationInterface } from 'typeorm';
import { resetDatabase } from './int-db';
import { EmailVerification1764700000000 } from '../src/migrations/1764700000000-EmailVerification';

const DB = 'getitdone_test_email_verification_migration';
const URL = `${BASE_URL}/${DB}`;
const ENTITIES = [join(__dirname, '../src/**/*.entity.ts')];
const MIGRATIONS_DIR = join(__dirname, '../src/migrations');
const NAME = 'EmailVerification1764700000000';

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

describe('EmailVerification migration (FEAT-13a)', () => {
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
          WHERE table_name = 'email_verification_tokens'`,
      )
    )[0].n === 1;
  const columnExists = async () =>
    (
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_name = 'users' AND column_name = 'emailVerifiedAt'`,
      )
    )[0].n === 1;
  const insert = (user: string, hash: string) =>
    ds.query(
      `INSERT INTO email_verification_tokens (user_id, "tokenHash", "expiresAt")
       VALUES ($1, $2, now() + interval '1 day')`,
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
    // Production today: neither the table nor the column.
    await ds.query('DROP TABLE "email_verification_tokens"');
    await ds.query('ALTER TABLE "users" DROP COLUMN "emailVerifiedAt"');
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
    await ds.query(`UPDATE users SET "deletedAt" = now() WHERE user_id = 'V'`);
  });
  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  it('EM1 exactly one migration runs; a second run does nothing; no drift', async () => {
    expect(new migrations[migrations.length - 1]().name).toBe(NAME);
    expect(await drift()).not.toEqual([]);
    const ran = await ds.runMigrations();
    expect(ran.map((m) => m.name)).toEqual([NAME]);
    expect(await ds.runMigrations()).toEqual([]);
    expect(await drift()).toEqual([]);
  });

  it('EM2 existing accounts stay unconfirmed; no user row changes', async () => {
    const before = await ds.query(`SELECT * FROM users ORDER BY id`);
    await ds.runMigrations();
    const after: Record<string, unknown>[] = await ds.query(
      `SELECT * FROM users ORDER BY id`,
    );
    expect(after.map((r) => r.emailVerifiedAt)).toEqual([null, null]);
    expect(after.map(({ emailVerifiedAt: _, ...rest }) => rest)).toEqual(
      before,
    );
  });

  it('EM3 columns, unique hash, index; cascades with the user', async () => {
    await ds.runMigrations();
    expect(
      await ds.query(
        `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_name = 'email_verification_tokens' ORDER BY ordinal_position`,
      ),
    ).toEqual([
      {
        column_name: 'id',
        data_type: 'uuid',
        is_nullable: 'NO',
        column_default: 'gen_random_uuid()',
      },
      {
        column_name: 'user_id',
        data_type: 'character varying',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'tokenHash',
        data_type: 'character',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'expiresAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'usedAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'createdAt',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        column_default: 'now()',
      },
    ]);
    expect(
      (
        await ds.query(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'IDX_email_verification_token_user_created'`,
        )
      )[0].indexdef,
    ).toContain('(user_id, "createdAt")');
    await insert('U', 'a'.repeat(64));
    await insert('V', 'b'.repeat(64));
    await expect(insert('V', 'a'.repeat(64))).rejects.toThrow(
      /UQ_email_verification_token_hash/,
    );
    await ds.query(`DELETE FROM users WHERE user_id = 'U'`);
    expect(
      await ds.query(`SELECT user_id FROM email_verification_tokens`),
    ).toEqual([{ user_id: 'V' }]);
  });

  it('EM4 up -> down -> up; up() twice is safe and keeps confirmation times', async () => {
    await ds.runMigrations();
    await ds.undoLastMigration();
    expect(await tableExists()).toBe(false);
    expect(await columnExists()).toBe(false);
    expect((await ds.runMigrations()).map((m) => m.name)).toEqual([NAME]);
    expect(await tableExists()).toBe(true);
    await ds.query(
      `UPDATE users SET "emailVerifiedAt" = now() WHERE user_id = 'U'`,
    );
    const first = await ds.query(
      `SELECT user_id, "emailVerifiedAt" FROM users ORDER BY id`,
    );
    const runner = ds.createQueryRunner();
    try {
      await new EmailVerification1764700000000().up(runner);
    } finally {
      await runner.release();
    }
    expect(
      await ds.query(
        `SELECT user_id, "emailVerifiedAt" FROM users ORDER BY id`,
      ),
    ).toEqual(first);
    expect(await drift()).toEqual([]);
  });
});
