import { execFileSync } from 'child_process';
import { join } from 'path';
import { BASE_URL } from './int-env';
import { resetDatabase } from './int-db';

/**
 * R4a: `timestamp` columns read 8 hours early on a host in Singapore. A child
 * process (jest cannot switch its own clock) with TZ=Asia/Singapore saves and
 * reads a createdAt, once without and once with src/utc.
 */
const DB = 'getitdone_test_tz';

function probe(withUtc: boolean): {
  tz: string;
  createdAt: string;
  dbNow: string;
  fixed: string;
} {
  const root = join(__dirname, '..');
  const out = execFileSync(
    process.execPath,
    [
      '-r',
      'ts-node/register/transpile-only',
      join(__dirname, 'tz-probe.ts'),
      ...(withUtc ? ['--utc'] : []),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        TZ: 'Asia/Singapore',
        DATABASE_URL: `${BASE_URL}/${DB}`,
      },
      encoding: 'utf8',
    },
  );
  return JSON.parse(out) as ReturnType<typeof probe>;
}

describe('TZ=UTC (R4a)', () => {
  beforeAll(async () => {
    await resetDatabase(BASE_URL, DB);
  });

  it('without the guard, a Singapore host reads timestamp columns 8 h early', () => {
    const r = probe(false);
    expect(r.tz).toBe('Asia/Singapore');
    expect(r.fixed).toBe('2025-12-31T16:00:00.000Z');
    const skew = Date.parse(r.dbNow) - Date.parse(r.createdAt);
    expect(Math.round(skew / 3_600_000)).toBe(8);
  });

  it('with src/utc, createdAt reads back as the database clock', () => {
    const r = probe(true);
    expect(r.tz).toBe('UTC');
    expect(r.fixed).toBe('2026-01-01T00:00:00.000Z');
    const skew = Math.abs(Date.parse(r.dbNow) - Date.parse(r.createdAt));
    expect(skew).toBeLessThan(1000);
  });
});
