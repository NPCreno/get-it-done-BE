/**
 * ANL-01 admin analytics through the real app: the internal routes need the
 * internal secret (a user token is not enough), signup method and campaign
 * tag are stored, activity and events are counted once, the rollup is
 * idempotent, the answers have the contract's shapes, and no answer carries
 * an email, username or user id.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { API_CONTRACT } from '../src/common/api-contract';
import { UsageService } from '../src/analytics/usage.service';

const SECRET = 'analytics-internal-secret-0123456789';
const A = API_CONTRACT.analytics;
const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);
const keys = (o: object) => Object.keys(o).sort();
const sorted = (a: readonly string[]) => [...a].sort();

describe('Admin analytics (ANL-01)', () => {
  let app: INestApplication;
  let usage: UsageService;
  let U: TestUser;
  let V: TestUser;
  const server = () => app.getHttpServer();
  const get = (path: string, secret: string | null = SECRET) => {
    const r = request(server()).get(`/api/internal/analytics/${path}`);
    return secret ? r.set('X-Internal-Secret', secret) : r;
  };
  const counter = async (event: string): Promise<number> =>
    (
      await q(
        `SELECT COALESCE(sum("count"), 0)::int AS n FROM daily_counters
          WHERE event = $1 AND day = (now() AT TIME ZONE 'UTC')::date`,
        [event],
      )
    )[0].n;

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = SECRET;
    app = await createTestApp();
    usage = app.get(UsageService);
    U = await signupAndLogin(app, 'an_u');
    V = await signupAndLogin(app, 'an_v');
  });
  afterAll(async () => {
    delete process.env.INTERNAL_API_SECRET;
    await app.close();
  });

  it('AN1 every route refuses a caller without the internal secret', async () => {
    for (const path of ['growth', 'engagement', 'health', 'feedback']) {
      expect((await get(path, null)).status).toBe(403);
      expect((await get(path, 'wrong-secret')).status).toBe(403);
      expect((await get(path, null).set(bearer(U))).status).toBe(403);
    }
    const roll = await request(server())
      .post('/api/internal/analytics/rollup')
      .set(bearer(U));
    expect(roll.status).toBe(403);
  });

  it('AN2 signup stores method, source and campaign; drops a bad tag', async () => {
    const ok = await request(server()).post('/api/user/create').send({
      fullname: 'Ref Person',
      username: 'user_an_ref',
      email: 'an_ref@example.com',
      password: 'passw0rd1',
      ref: '  Launch-Week ',
      campaign: 'Spring_2027',
    });
    expect(ok.status).toBe(201);
    for (const k of ['signupRef', 'signupMethod', 'signupCampaign'])
      expect(ok.body.data[k]).toBeUndefined();
    const bad = await request(server())
      .post('/api/user/create')
      .send({
        fullname: 'Bad Ref',
        username: 'user_an_bad',
        email: 'an_bad@example.com',
        password: 'passw0rd1',
        ref: '../etc/passwd',
        campaign: 'x'.repeat(41),
      });
    expect(bad.status).toBe(201);
    const rows = await q(
      `SELECT username, "signupMethod", "signupRef", "signupCampaign" FROM users
        WHERE username IN ('user_an_ref', 'user_an_bad') ORDER BY username`,
    );
    expect(rows).toEqual([
      {
        username: 'user_an_bad',
        signupMethod: 'email',
        signupRef: null,
        signupCampaign: null,
      },
      {
        username: 'user_an_ref',
        signupMethod: 'email',
        signupRef: 'launch-week',
        signupCampaign: 'spring_2027',
      },
    ]);
  });

  it('AN3 a signed-in request counts the user active once a day', async () => {
    await usage.settled();
    const before = await counter('active_user');
    await request(server()).get('/api/notifications').set(bearer(U));
    await request(server()).get('/api/notifications').set(bearer(U));
    await request(server()).get('/api/notifications').set(bearer(V));
    await usage.settled();
    const after = await counter('active_user');
    // signupAndLogin made no authorized call, so both are new today.
    expect(after - before).toBe(2);
    const rows = await q(
      `SELECT ("lastActiveOn" = (now() AT TIME ZONE 'UTC')::date) AS today
         FROM users WHERE username IN ($1, $2)`,
      [U.username, V.username],
    );
    expect(rows).toEqual([{ today: true }, { today: true }]);
  });

  it('AN4 failed logins, searches and rate limits are counted, without ids', async () => {
    const before = await counter('login_failed');
    await request(server())
      .post('/api/user/loginUsername')
      .send({ username: U.username, password: 'wrongpassw0rd' });
    const s0 = await counter('search');
    await request(server()).get('/api/search?q=hello').set(bearer(U));
    await request(server()).get('/api/search?q=h').set(bearer(U));
    await usage.settled();
    expect((await counter('login_failed')) - before).toBe(1);
    // A query too short to search is not counted.
    expect((await counter('search')) - s0).toBe(1);
    const cols = await q(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'daily_counters' ORDER BY column_name`,
    );
    expect(cols.map((c: { column_name: string }) => c.column_name)).toEqual([
      'count',
      'day',
      'event',
    ]);
  });

  it('AN5 growth: groups of 1-4 show no number; totals still count them', async () => {
    const res = await get('growth?days=7');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const d = res.body.data;
    expect(keys(d)).toEqual(sorted(A.fields.growth));
    expect(keys(d.range)).toEqual(sorted(A.fields.range));
    expect(keys(d.totals)).toEqual(sorted(A.fields.totals));
    expect(d.previousRange).toBeNull();
    expect(d.previousSeries).toBeNull();
    expect(d.series).toHaveLength(7);
    expect(keys(d.series[0])).toEqual(sorted(A.fields.growthDay));
    expect(d.series[6].signups).toBe(4);
    expect(d.totals).toMatchObject({
      users: 4,
      signupsInRange: 4,
      usersAtStart: 0,
    });
    for (const m of d.methods) expect(keys(m)).toEqual(sorted(A.fields.method));
    // 4 email signups: a small group.
    expect(d.methods[0]).toEqual({
      method: 'email',
      count: null,
      rate: null,
      verifiedRate: null,
      small: true,
    });
    expect(d.methods[1]).toMatchObject({
      method: 'google',
      count: 0,
      small: false,
    });
    // direct 3 and launch-week 1: both small, folded into one row.
    expect(d.sources).toEqual([
      { ref: 'other', count: null, rate: null, groups: 2 },
    ]);
    expect(d.campaigns).toEqual([
      { ref: 'other', count: null, rate: null, groups: 1 },
    ]);

    await q(
      `INSERT INTO users (user_id, fullname, username, email, password, tier, role,
                          status, "signupMethod", "signupRef", "emailVerifiedAt")
       SELECT 'user-an-g' || i, 'G', 'user_an_g' || i, 'an_g' || i || '@example.com',
              'x', 'free', 'standard', 'active', 'google', 'producthunt',
              CASE WHEN i <= 3 THEN now() END
         FROM generate_series(1, 6) i`,
    );
    const two = (await get('growth?days=7&compare=1')).body.data;
    expect(two.methods[1]).toEqual({
      method: 'google',
      count: 6,
      rate: 0.6,
      verifiedRate: 0.5,
      small: false,
    });
    expect(two.sources[0]).toEqual({
      ref: 'producthunt',
      count: 6,
      rate: 0.6,
      groups: null,
    });
    expect(two.sources[1]).toEqual({
      ref: 'other',
      count: null,
      rate: null,
      groups: 2,
    });
    expect(two.totals).toMatchObject({
      users: 10,
      signupsInRange: 10,
      verified: 3,
    });
    expect(two.previousRange.days).toBe(7);
    expect(two.previousSeries).toHaveLength(7);
    expect(two.previousSeries[6].date < two.series[0].date).toBe(true);
    expect(two.previousTotals).toMatchObject({ signupsInRange: 0, users: 0 });
  });

  it('AN6 engagement: active counts, activation, retention, features over active users', async () => {
    const res = await get('engagement?compare=1');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(keys(d)).toEqual(sorted(A.fields.engagement));
    expect(keys(d.active)).toEqual(sorted(A.fields.active));
    expect(d.active).toMatchObject({ dau: 2, wau: 2, mau: 2, stickiness: 1 });
    expect(d.series).toHaveLength(A.daysDefault);
    expect(d.previousSeries).toHaveLength(A.daysDefault);
    expect(keys(d.series[0])).toEqual(sorted(A.fields.engagementDay));
    expect(d.activation).toEqual({ cohort: 0, activated: 0, rate: null });
    expect(d.previousActivation).toEqual({
      cohort: 0,
      activated: 0,
      rate: null,
    });
    expect(d.retention).toHaveLength(A.cohortWeeks);
    const last = d.retention[A.cohortWeeks - 1];
    expect(keys(last)).toEqual(sorted(A.fields.cohort));
    // 10 accounts this week, none old enough for day 1 yet.
    expect(last).toMatchObject({ size: 10, day1: null, small: false });
    expect(d.features.map((f: { key: string }) => f.key)).toEqual([
      ...A.features,
    ]);
    for (const f of d.features)
      expect(keys(f)).toEqual(sorted(A.fields.feature));
    // 2 active users: none on Bulletin, both on Legacy (a small group).
    expect(d.features[0]).toMatchObject({
      key: 'bulletin',
      users: 0,
      small: false,
    });
    expect(d.features[1]).toMatchObject({
      key: 'legacy',
      users: null,
      small: true,
    });
    expect(d.features[5]).toMatchObject({
      key: 'search',
      users: null,
      count: 1,
    });
  });

  it('AN7 the rollup writes each closed day once and is recorded; a custom range reads it', async () => {
    await q(
      `INSERT INTO users (user_id, fullname, username, email, password, tier,
                          role, status, "createdAt", "signupMethod", "signupCampaign")
       VALUES ('user-an-old', 'Old', 'user_an_old', 'an_old@example.com', 'x',
               'free', 'standard', 'active',
               (now() AT TIME ZONE 'UTC') - interval '3 days', 'google', 'winter')`,
    );
    const roll = () =>
      request(server())
        .post('/api/internal/analytics/rollup')
        .set('X-Internal-Secret', SECRET);
    const first = await roll();
    expect(first.status).toBe(200);
    expect(first.body.data.days).toBe(3);
    expect((await roll()).body.data.days).toBe(0);
    await usage.settled();
    const runs = await q(
      `SELECT ok, items FROM job_runs WHERE job = 'analytics_rollup' ORDER BY "startedAt"`,
    );
    expect(runs).toEqual([
      { ok: true, items: 3 },
      { ok: true, items: 0 },
    ]);
    const rows = await q(
      `SELECT metrics FROM daily_stats WHERE day = (now() AT TIME ZONE 'UTC')::date - 3`,
    );
    expect(rows[0].metrics).toMatchObject({
      signups: 1,
      methods: { google: 1, email: 0 },
      refs: { direct: 1 },
      campaigns: { winter: 1 },
      dau: null,
      counters: null,
    });
    const today = (
      await q(`SELECT (now() AT TIME ZONE 'UTC')::date::text AS d`)
    )[0].d;
    const day = (n: number) =>
      new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const custom = (await get(`growth?from=${day(3)}&to=${day(1)}`)).body.data;
    expect(custom.range).toEqual({ from: day(3), to: day(1), days: 3 });
    expect(custom.series.map((r: { signups: number }) => r.signups)).toEqual([
      1, 0, 0,
    ]);
    expect(custom.closedThrough).toBe(day(1));
  });

  it('AN8 health: counters per day, email by kind, purge runs, storage vs caps', async () => {
    const purge = await request(server())
      .post('/api/internal/trash/purge')
      .set('X-Internal-Secret', SECRET);
    expect(purge.status).toBe(200);
    await usage.settled();
    const res = await get('health?days=3');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(keys(d)).toEqual(sorted(A.fields.health));
    expect(keys(d.series[2])).toEqual(sorted(A.fields.healthDay));
    expect(d.series[2]).toMatchObject({
      loginFailed: 1,
      trashPurgeRuns: 1,
      trashPurged: 0,
    });
    expect(d.series[0].loginFailed).toBeNull();
    expect(d.email.map((e: { kind: string }) => e.kind)).toEqual([
      ...A.emailKinds,
    ]);
    for (const e of d.email) expect(keys(e)).toEqual(sorted(A.fields.email));
    expect(keys(d.runs)).toEqual(sorted(A.fields.runs));
    expect(d.runs).toMatchObject({
      job: 'trash_purge',
      inRange: 1,
      ok: 1,
      failed: 0,
    });
    expect(keys(d.runs.latest[0])).toEqual(sorted(A.fields.run));
    expect(d.runs.latest[0]).toMatchObject({ items: 0, ok: true });
    expect(keys(d.storage)).toEqual(sorted(A.fields.storage));
    expect(d.storage).toMatchObject({
      maxStickersPerUser: API_CONTRACT.bulletin.maxStickers,
      uploadCapBytes: 1024 * 1024 * 1024,
      databaseCapBytes: 512 * 1024 * 1024,
    });
    expect(d.storage.databaseBytes).toBeGreaterThan(0);
  });

  it('AN9 feedback: filters, counts, search, paging and mark read; no writer or page', async () => {
    for (const [category, message] of [
      ['idea', 'First note here'],
      ['bug', 'Second note 100% here'],
    ]) {
      const r = await request(server())
        .post('/api/feedback')
        .set(bearer(U))
        .send({ category, message, page: '/dashboard' });
      expect(r.status).toBe(201);
    }
    const all = (await get('feedback?compare=1')).body.data;
    expect(keys(all)).toEqual(sorted(A.fields.feedback));
    expect(all).toMatchObject({
      total: 2,
      counts: { all: 2, bug: 1, idea: 1, other: 0 },
      unread: 2,
      newInRange: 2,
      previousNewInRange: 0,
    });
    expect(keys(all.items[0])).toEqual(sorted(A.fields.feedbackItem));
    expect(all.items[0]).toMatchObject({ category: 'bug', read: false });
    const bugs = (await get('feedback?category=bug')).body.data;
    expect(bugs.total).toBe(1);
    expect(bugs.items.map((i: { message: string }) => i.message)).toEqual([
      'Second note 100% here',
    ]);
    // % is a plain character, not a wildcard.
    expect((await get('feedback?q=100%25')).body.data.total).toBe(1);
    expect((await get('feedback?q=first')).body.data.items[0].message).toBe(
      'First note here',
    );
    const page2 = (await get('feedback?limit=1&offset=1')).body.data;
    expect(page2.items.map((i: { message: string }) => i.message)).toEqual([
      'First note here',
    ]);
    const read = await request(server())
      .post(`/api/internal/analytics/feedback/${all.items[0].id}/read`)
      .set('X-Internal-Secret', SECRET);
    expect(read.status).toBe(200);
    expect(read.body.data).toEqual({ id: all.items[0].id, read: true });
    const after = (await get('feedback')).body.data;
    expect(after.unread).toBe(1);
    expect(after.items[0].read).toBe(true);
    for (const id of ['00000000-0000-4000-8000-000000000000', 'nope'])
      expect(
        (
          await request(server())
            .post(`/api/internal/analytics/feedback/${id}/read`)
            .set('X-Internal-Secret', SECRET)
        ).status,
      ).toBe(404);
    expect(
      (
        await request(server()).post(
          `/api/internal/analytics/feedback/${all.items[0].id}/read`,
        )
      ).status,
    ).toBe(403);
  });

  it('AN10 bad ranges and filters are 400', async () => {
    const t = (await q(`SELECT (now() AT TIME ZONE 'UTC')::date AS d`))[0]
      .d as Date;
    const iso = (n: number) =>
      new Date(t.getTime() + n * 86_400_000).toISOString().slice(0, 10);
    for (const p of [
      'growth?days=0',
      'growth?days=366',
      'health?days=x',
      `growth?from=${iso(-3)}`,
      `growth?from=${iso(-3)}&to=${iso(1)}`,
      `growth?from=${iso(-1)}&to=${iso(-3)}`,
      `growth?from=${iso(-400)}&to=${iso(0)}`,
      `growth?days=7&from=${iso(-3)}&to=${iso(0)}`,
      'growth?from=2026-02-30&to=2026-03-01',
      'engagement?compare=yes',
      'feedback?limit=101',
      'feedback?category=praise',
      `feedback?q=${'x'.repeat(101)}`,
    ])
      expect([p, (await get(p)).status]).toEqual([p, 400]);
  });

  it('AN11 no answer carries an email, username or user id', async () => {
    const bodies = await Promise.all(
      [
        'growth?days=365&compare=1',
        'engagement?days=365&compare=1',
        'health?days=365&compare=1',
        'feedback?limit=100',
      ].map(async (p) => JSON.stringify((await get(p)).body)),
    );
    const all = bodies.join('\n');
    for (const u of [U, V])
      for (const secret of [u.email, u.username, u.user_id])
        expect(all).not.toContain(secret);
    expect(all).not.toContain('@example.com');
    expect(all).not.toContain('user-an-');
    expect(all).not.toContain('/dashboard');
  });
});
