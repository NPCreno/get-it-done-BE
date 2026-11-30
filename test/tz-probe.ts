/**
 * R4a: run by test/utc.int-spec.ts in a child process whose TZ is
 * Asia/Singapore. With `--utc` it loads src/utc first (as main.ts and
 * data-source.ts do). Saves a row with a `timestamp` createdAt (default
 * now(), like the entities) and prints what pg reads back next to the
 * database clock, as JSON.
 */
const useUtc = process.argv.includes('--utc');
// eslint-disable-next-line @typescript-eslint/no-require-imports
if (useUtc) require('../src/utc');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client } = require('pg');

async function main(): Promise<void> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query(
      `CREATE TEMP TABLE "tz_probe" ("createdAt" timestamp NOT NULL DEFAULT now())`,
    );
    await c.query(`INSERT INTO "tz_probe" DEFAULT VALUES`);
    const r = await c.query(
      `SELECT "createdAt", now() AS "dbNow",
              '2026-01-01 00:00:00'::timestamp AS "fixed" FROM "tz_probe"`,
    );
    const row = r.rows[0] as { createdAt: Date; dbNow: Date; fixed: Date };
    process.stdout.write(
      JSON.stringify({
        tz: process.env.TZ,
        createdAt: row.createdAt.toISOString(),
        dbNow: row.dbNow.toISOString(),
        fixed: row.fixed.toISOString(),
      }),
    );
  } finally {
    await c.end();
  }
}

main().catch((e: unknown) => {
  process.stderr.write(String(e));
  process.exit(1);
});
