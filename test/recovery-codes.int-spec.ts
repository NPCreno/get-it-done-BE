/**
 * FEAT-12a: recovery codes. GET/POST /api/users/me/recovery-codes and the
 * public POST /api/auth/recover (one-time codes, one 400 for every failure,
 * a per-identifier lockout of its own, every session ended, a notification).
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { AccountMaintenanceService } from '../src/user/account-maintenance.service';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

const FAILED = "That username or email and recovery code don't match.";
const LOCKED = 'Too many tries. Wait 15 minutes and try again.';
const CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const NEW_PASSWORD = 'n3wpassword';

describe('recovery codes (FEAT-12a)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });

  const status = (u: TestUser) =>
    request(server()).get('/api/users/me/recovery-codes').set(bearer(u));
  const create = (u: TestUser, currentPassword = u.password) =>
    request(server())
      .post('/api/users/me/recovery-codes')
      .set(bearer(u))
      .send({ currentPassword });
  const createCodes = async (u: TestUser): Promise<string[]> => {
    const res = await create(u);
    expect(res.status).toBe(201);
    return res.body.data.codes as string[];
  };
  const recover = (body: object) =>
    request(server()).post('/api/auth/recover').send(body);
  const login = (username: string, password: string) =>
    request(server())
      .post('/api/user/loginUsername')
      .send({ username, password });
  const refresh = (token: string) =>
    request(server()).post('/api/auth/refresh').send({ refreshToken: token });
  const expectFailed = (res: request.Response) => {
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(FAILED);
  };

  it('R1 creating codes needs a token and the right password', async () => {
    const u = await signupAndLogin(app, 'rc1');
    expect(
      (
        await request(server())
          .post('/api/users/me/recovery-codes')
          .send({ currentPassword: u.password })
      ).status,
    ).toBe(401);
    const wrong = await create(u, 'wrong-pass-1');
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toBe("Your current password isn't right.");
    expect(
      (await q(`SELECT 1 FROM recovery_codes WHERE user_id = $1`, [u.user_id]))
        .length,
    ).toBe(0);
    expect((await create(u, '')).status).toBe(400);

    const res = await create(u);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['status', 'data']);
    expect(Object.keys(res.body.data)).toEqual(['codes', 'createdAt']);
    const codes: string[] = res.body.data.codes;
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(CODE);
    expect(res.body.data.createdAt).toMatch(/Z$/);
    // Only hashes are stored.
    const rows = await q(
      `SELECT "codeHash", "usedAt" FROM recovery_codes WHERE user_id = $1`,
      [u.user_id],
    );
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.usedAt).toBeNull();
      expect(codes.map((c) => c.replace(/-/g, ''))).not.toContain(r.codeHash);
    }
    const notif = await q(
      `SELECT type, message, "actionTarget" FROM notifications
        WHERE user_id = $1 AND title = 'New recovery codes'`,
      [u.user_id],
    );
    expect(notif).toEqual([
      {
        type: 'info',
        message: 'New recovery codes created. Your old codes no longer work.',
        actionTarget: '/profileSettings',
      },
    ]);
  });

  it('R2 GET gives counts only, never codes', async () => {
    const u = await signupAndLogin(app, 'rc2');
    expect(
      (await request(server()).get('/api/users/me/recovery-codes')).status,
    ).toBe(401);
    const empty = await status(u);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({
      status: 'success',
      data: { total: 0, remaining: 0, createdAt: null },
    });
    const created = await create(u);
    const codes: string[] = created.body.data.codes;
    const res = await status(u);
    expect(res.body).toEqual({
      status: 'success',
      data: {
        total: 10,
        remaining: 10,
        createdAt: created.body.data.createdAt,
      },
    });
    const text = JSON.stringify(res.body);
    for (const c of codes) {
      expect(text).not.toContain(c);
      expect(text).not.toContain(c.replace(/-/g, ''));
    }
  });

  it('R3 creating again makes the old codes fail', async () => {
    const u = await signupAndLogin(app, 'rc3');
    const old = await createCodes(u);
    const fresh = await createCodes(u);
    expect(fresh).not.toEqual(old);
    expect((await status(u)).body.data).toMatchObject({
      total: 10,
      remaining: 10,
    });
    expectFailed(
      await recover({
        identifier: u.username,
        code: old[0],
        newPassword: NEW_PASSWORD,
      }),
    );
    const ok = await recover({
      identifier: u.username,
      code: fresh[0],
      newPassword: NEW_PASSWORD,
    });
    expect(ok.status).toBe(200);
  });

  it('R4 recover with a username: code used, password set, every session ended, notification', async () => {
    const u = await signupAndLogin(app, 'rc4');
    // a second login session too
    const second = await login(u.username, u.password);
    const codes = await createCodes(u);
    // case, spaces and no dashes are accepted
    const typed = ` ${codes[0].replace(/-/g, ' ').toLowerCase()} `;
    const res = await recover({
      identifier: ` ${u.username} `,
      code: typed,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'success', data: { remaining: 9 } });

    // the old refresh tokens fail (both sessions), the old password fails
    expect((await refresh(u.refresh)).status).toBe(401);
    expect(
      (await refresh(second.body.data.refresh_token as string)).status,
    ).toBe(401);
    expect((await login(u.username, u.password)).status).toBe(401);
    expect((await login(u.username, NEW_PASSWORD)).status).toBe(201);

    const user = (
      await q(`SELECT "passwordChangedAt" FROM users WHERE user_id = $1`, [
        u.user_id,
      ])
    )[0];
    expect(user.passwordChangedAt).not.toBeNull();
    const notif = await q(
      `SELECT type, message, "actionTarget" FROM notifications
        WHERE user_id = $1 AND title = 'Password reset'`,
      [u.user_id],
    );
    expect(notif).toEqual([
      {
        type: 'info',
        message:
          'Your password was reset with a recovery code. You have 9 codes left.',
        actionTarget: '/profileSettings',
      },
    ]);

    // a used code fails
    expectFailed(
      await recover({
        identifier: u.username,
        code: codes[0],
        newPassword: 'an0therpass',
      }),
    );
  });

  it('R5 recover with an email (any case); remaining counts down; low adds the hint', async () => {
    const u = await signupAndLogin(app, 'rc5');
    const codes = await createCodes(u);
    for (let i = 0; i < 8; i++) {
      const res = await recover({
        identifier: i % 2 ? u.email.toUpperCase() : u.email,
        code: codes[i],
        newPassword: `pass${i}word`,
      });
      expect(res.status).toBe(200);
      expect(res.body.data.remaining).toBe(9 - i);
    }
    expect((await status(u)).body.data).toMatchObject({
      total: 10,
      remaining: 2,
    });
    const last = await q(
      `SELECT message FROM notifications
        WHERE user_id = $1 AND title = 'Password reset'
        ORDER BY id DESC LIMIT 1`,
      [u.user_id],
    );
    expect(last[0].message).toBe(
      'Your password was reset with a recovery code. You have 2 codes left. Create new codes in Settings.',
    );
    const r9 = await recover({
      identifier: u.email,
      code: codes[8],
      newPassword: NEW_PASSWORD,
    });
    expect(r9.body.data.remaining).toBe(1);
    const r10 = await recover({
      identifier: u.email,
      code: codes[9],
      newPassword: NEW_PASSWORD,
    });
    expect(r10.body.data.remaining).toBe(0);
    const msg = await q(
      `SELECT message FROM notifications
        WHERE user_id = $1 AND title = 'Password reset'
        ORDER BY id DESC LIMIT 1`,
      [u.user_id],
    );
    expect(msg[0].message).toBe(
      'Your password was reset with a recovery code. You have 0 codes left. Create new codes in Settings.',
    );
    // no codes left: the same 400
    expectFailed(
      await recover({
        identifier: u.email,
        code: codes[0],
        newPassword: NEW_PASSWORD,
      }),
    );
  });

  it("R6 another user's code, an unknown user, no codes and a deleted user all get the same 400", async () => {
    const a = await signupAndLogin(app, 'rc6a');
    const b = await signupAndLogin(app, 'rc6b');
    const none = await signupAndLogin(app, 'rc6c');
    const aCodes = await createCodes(a);
    await createCodes(b);
    const bodies = [
      // b with a's code
      { identifier: b.username, code: aCodes[0] },
      // unknown username and email
      { identifier: 'user_nobody_here', code: aCodes[1] },
      { identifier: 'nobody@example.com', code: aCodes[1] },
      // an account with no codes
      { identifier: none.username, code: aCodes[1] },
      // nonsense code
      { identifier: a.username, code: 'not-a-code' },
    ];
    const answers = [];
    for (const body of bodies) {
      const res = await recover({ ...body, newPassword: NEW_PASSWORD });
      expectFailed(res);
      answers.push(res.body);
    }
    for (const body of answers) expect(body).toEqual(answers[0]);
    // a's codes all still work: none was used by the attempts above
    expect((await status(a)).body.data.remaining).toBe(10);

    // a deleted user fails even with a right code
    const del = await request(server())
      .post('/api/users/me/delete')
      .set(bearer(a))
      .send({ password: a.password });
    expect(del.status).toBe(200);
    const res = await recover({
      identifier: a.username,
      code: aCodes[2],
      newPassword: NEW_PASSWORD,
    });
    expectFailed(res);
    expect(res.body).toEqual(answers[0]);
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM recovery_codes
            WHERE user_id = $1 AND "usedAt" IS NOT NULL`,
          [a.user_id],
        )
      )[0].n,
    ).toBe(0);
  });

  it('R7 the 6th bad try is 429 with Retry-After; login is not locked; per identifier', async () => {
    const u = await signupAndLogin(app, 'rc7');
    const codes = await createCodes(u);
    for (let i = 0; i < 5; i++) {
      expectFailed(
        await recover({
          identifier: u.username,
          code: 'AAAA-AAAA-AAAA-AAAA',
          newPassword: NEW_PASSWORD,
        }),
      );
    }
    // locked: even the right code is refused
    const sixth = await recover({
      identifier: u.username,
      code: codes[0],
      newPassword: NEW_PASSWORD,
    });
    expect(sixth.status).toBe(429);
    expect(sixth.body).toEqual({ statusCode: 429, message: LOCKED });
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(14 * 60);
    expect((await status(u)).body.data.remaining).toBe(10);
    // the login lockout has its own counters
    expect((await login(u.username, u.password)).status).toBe(201);
    // the email is a separate identifier
    const byEmail = await recover({
      identifier: u.email,
      code: codes[0],
      newPassword: NEW_PASSWORD,
    });
    expect(byEmail.status).toBe(200);
  });

  it('R8 a success clears the lockout count; failed logins never lock recovery', async () => {
    const u = await signupAndLogin(app, 'rc8');
    const codes = await createCodes(u);
    for (let i = 0; i < 5; i++) await login(u.username, 'wrong-password-1');
    expect((await login(u.username, u.password)).status).toBe(429);
    for (let i = 0; i < 4; i++)
      expectFailed(
        await recover({
          identifier: u.username,
          code: 'AAAA-AAAA-AAAA-AAAA',
          newPassword: NEW_PASSWORD,
        }),
      );
    const ok = await recover({
      identifier: u.username,
      code: codes[0],
      newPassword: NEW_PASSWORD,
    });
    expect(ok.status).toBe(200);
    for (let i = 0; i < 4; i++)
      expectFailed(
        await recover({
          identifier: u.username,
          code: 'AAAA-AAAA-AAAA-AAAA',
          newPassword: NEW_PASSWORD,
        }),
      );
    const again = await recover({
      identifier: u.username,
      code: codes[1],
      newPassword: NEW_PASSWORD,
    });
    expect(again.status).toBe(200);
  });

  it('R9 a bad body is 400 from validation and counts nothing', async () => {
    const u = await signupAndLogin(app, 'rc9');
    const codes = await createCodes(u);
    for (const body of [
      {},
      { identifier: u.username, code: codes[0] },
      { identifier: u.username, code: codes[0], newPassword: 'short' },
      { identifier: u.username, code: codes[0], newPassword: 'nonumberhere' },
      { identifier: u.username, code: 'x'.repeat(33), newPassword: 'abc12345' },
      { identifier: '   ', code: codes[0], newPassword: 'abc12345' },
    ]) {
      const res = await recover(body);
      expect(res.status).toBe(400);
      expect(res.body.message).not.toBe(FAILED);
    }
    expect((await status(u)).body.data.remaining).toBe(10);
    expect(
      (
        await recover({
          identifier: u.username,
          code: codes[0],
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBe(200);
  });

  it('R10 the purge removes the codes with the account', async () => {
    const u = await signupAndLogin(app, 'rc10');
    await createCodes(u);
    const del = await request(server())
      .post('/api/users/me/delete')
      .set(bearer(u))
      .send({ password: u.password });
    expect(del.status).toBe(200);
    const count = async () =>
      (
        await q(
          `SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1`,
          [u.user_id],
        )
      )[0].n;
    expect(await count()).toBe(10);
    await app
      .get(AccountMaintenanceService)
      .purge(
        new Date(new Date(del.body.data.deletedAt).getTime() + 31 * 86_400_000),
      );
    expect(await count()).toBe(0);
  });
});
