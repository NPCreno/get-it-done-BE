/**
 * FEAT-02a: password reset by email link. GET /api/auth/password-reset,
 * POST .../request (always 202, the work queued after the answer, 3 links
 * an hour, a new link ends the older ones) and POST .../confirm (one use,
 * 30 minutes, every session ended, a notification). Brevo is NEVER called:
 * global fetch is mocked for the whole file and refuses any other URL.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { createHash } from 'crypto';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { PasswordResetService } from '../src/user/password-reset.service';
import { AuthMaintenanceService } from '../src/auth/auth-maintenance.service';
import { EmailVerificationService } from '../src/user/email-verification.service';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

const BREVO = 'https://api.brevo.com/v3/smtp/email';
// A fixed test value; the mocked fetch is the only thing that ever sees it.
const KEY = 'test-only-not-a-brevo-key';
const REQUESTED = 'If an account uses that email, a reset link is on its way.';
const UNAVAILABLE = "Email reset isn't available right now.";
const FAILED = 'This reset link is invalid or has expired. Ask for a new one.';
const NEW_PASSWORD = 'n3wpassword';
const MAIL_ENV = [
  'BREVO_API_KEY',
  'MAIL_FROM_EMAIL',
  'MAIL_FROM_NAME',
  'BREVO_SANDBOX',
] as const;

interface SentMail {
  headers: Record<string, string>;
  body: {
    sender: { name: string; email: string };
    to: { email: string; name: string }[];
    subject: string;
    htmlContent: string;
    textContent: string;
    tags: string[];
  };
}

/** The URL fetch was called with; refuses anything but Brevo's send URL. */
const assertBrevo = (input: string | URL | Request): void => {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url !== BREVO) throw new Error(`unexpected fetch ${url}`);
};

const tokenOf = (mail: SentMail): string => {
  const m = /#token=([A-Za-z0-9_-]+)/.exec(mail.body.textContent);
  if (!m) throw new Error('no token in the email');
  return m[1];
};

describe('password reset by email (FEAT-02a)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();
  const saved: Record<string, string | undefined> = {};
  let sent: SentMail[] = [];
  let brevoStatus = 201;
  let fetchMock: jest.SpyInstance;
  let logs: string[] = [];

  const mailOn = () => {
    process.env.BREVO_API_KEY = KEY;
    process.env.MAIL_FROM_EMAIL = 'sender@example.com';
    process.env.MAIL_FROM_NAME = 'Get It Done';
  };

  beforeAll(async () => {
    for (const k of MAIL_ENV) saved[k] = process.env[k];
    delete process.env.BREVO_SANDBOX;
    mailOn();
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((url, init) => {
        assertBrevo(url);
        sent.push({
          headers: init!.headers as Record<string, string>,
          body: JSON.parse(init!.body as string),
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({ messageId: `<m${sent.length}@relay.test>` }),
            {
              status: brevoStatus,
              headers: { 'content-type': 'application/json' },
            },
          ),
        );
      });
    for (const level of ['log', 'warn', 'error'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logs.push(args.map(String).join(' '));
        });
    app = await createTestApp();
    // FEAT-13a: signup queues a confirmation email; this suite counts reset
    // emails only (email-verification.int-spec.ts covers that one).
    jest
      .spyOn(app.get(EmailVerificationService), 'sendForNewAccount')
      .mockImplementation(() => undefined);
  }, 60000);
  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
    for (const k of MAIL_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  beforeEach(() => {
    sent = [];
    logs = [];
    brevoStatus = 201;
    mailOn();
  });
  const service = () => app.get(PasswordResetService);
  const status = () => request(server()).get('/api/auth/password-reset');
  const ask = async (email: string) => {
    const res = await request(server())
      .post('/api/auth/password-reset/request')
      .send({ email });
    await service().settled();
    return res;
  };
  const confirm = (token: string, newPassword = NEW_PASSWORD) =>
    request(server())
      .post('/api/auth/password-reset/confirm')
      .send({ token, newPassword });
  const login = (username: string, password: string) =>
    request(server())
      .post('/api/user/loginUsername')
      .send({ username, password });
  const expect202 = (res: request.Response) => {
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'success', message: REQUESTED });
  };
  const expectFailed = (res: request.Response) => {
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      statusCode: 400,
      message: FAILED,
      error: 'Bad Request',
    });
  };
  const linkFor = async (u: TestUser): Promise<string> => {
    expect202(await ask(u.email));
    expect(sent).toHaveLength(1);
    const token = tokenOf(sent[0]);
    sent = [];
    return token;
  };
  const tokenRows = (userId: string) =>
    q(
      `SELECT "tokenHash", "usedAt", "expiresAt", "createdAt"
         FROM password_reset_tokens WHERE user_id = $1 ORDER BY "createdAt"`,
      [userId],
    );

  it('P1 GET reports emailEnabled; off answers 503 and sends nothing', async () => {
    const on = await status();
    expect(on.status).toBe(200);
    expect(on.body).toEqual({
      status: 'success',
      data: { emailEnabled: true },
    });

    const u = await signupAndLogin(app, 'pr1');
    delete process.env.MAIL_FROM_EMAIL;
    expect((await status()).body).toEqual({
      status: 'success',
      data: { emailEnabled: false },
    });
    const off = await ask(u.email);
    expect(off.status).toBe(503);
    expect(off.body).toEqual({
      statusCode: 503,
      message: UNAVAILABLE,
      error: 'Service Unavailable',
    });
    process.env.MAIL_FROM_EMAIL = 'sender@example.com';
    delete process.env.BREVO_API_KEY;
    expect((await ask(u.email)).status).toBe(503);
    expect((await status()).body.data.emailEnabled).toBe(false);
    expect(sent).toEqual([]);
    expect(await tokenRows(u.user_id)).toEqual([]);
  });

  it('P2 an unknown email gets 202 and nothing is sent or stored', async () => {
    expect202(await ask('nobody-here@example.com'));
    expect(sent).toEqual([]);
    expect(
      (await q(`SELECT count(*)::int AS n FROM password_reset_tokens`))[0].n,
    ).toBe(0);
  });

  it('P3 a known email gets 202 and one send; the link works', async () => {
    const u = await signupAndLogin(app, 'pr3');
    const res = await ask(`  ${u.email.toUpperCase()} `);
    expect202(res);
    expect(sent).toHaveLength(1);
    const mail = sent[0];
    expect(mail.headers['api-key']).toBe(KEY);
    expect(mail.headers['X-Sib-Sandbox']).toBeUndefined();
    expect(mail.body.sender).toEqual({
      name: 'Get It Done',
      email: 'sender@example.com',
    });
    expect(mail.body.to).toEqual([{ email: u.email, name: 'Test pr3' }]);
    expect(mail.body.subject).toBe('Reset your Get It Done password');
    expect(mail.body.tags).toEqual(['password-reset']);
    expect(mail.body.textContent).toContain('Hi Test,');
    const token = tokenOf(mail);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mail.body.textContent).toContain(
      `http://localhost:3000/reset-password#token=${token}`,
    );
    // Only the hash is stored, with a 30-minute expiry.
    const rows = await tokenRows(u.user_id);
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(rows[0].usedAt).toBeNull();
    expect(
      new Date(rows[0].expiresAt).getTime() -
        new Date(rows[0].createdAt).getTime(),
    ).toBe(30 * 60_000);

    const ok = await confirm(token);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: 'success', data: {} });
    expect((await tokenRows(u.user_id))[0].usedAt).not.toBeNull();
  });

  it('P4 confirm works once; old password and refresh token fail; notification', async () => {
    const u = await signupAndLogin(app, 'pr4');
    const token = await linkFor(u);
    expect((await confirm(token)).status).toBe(200);
    expectFailed(await confirm(token));
    expectFailed(await confirm(token, 'an0therpass'));

    expect((await login(u.username, u.password)).status).toBe(401);
    expect((await login(u.username, NEW_PASSWORD)).status).toBe(201);
    expect(
      (
        await request(server())
          .post('/api/auth/refresh')
          .send({ refreshToken: u.refresh })
      ).status,
    ).toBe(401);
    const users = await q(
      `SELECT "passwordChangedAt", password FROM users WHERE user_id = $1`,
      [u.user_id],
    );
    expect(users[0].passwordChangedAt).not.toBeNull();
    expect(users[0].password).toMatch(/^\$2[aby]\$12\$/);

    const notif = await q(
      `SELECT type, title, message, "actionTarget" FROM notifications
        WHERE user_id = $1 AND title = 'Password reset'`,
      [u.user_id],
    );
    expect(notif).toEqual([
      {
        type: 'info',
        title: 'Password reset',
        message: 'Your password was reset with an email link.',
        actionTarget: '/profileSettings',
      },
    ]);
  });

  it('P5 a 4th request within the hour still answers 202 and sends nothing', async () => {
    const u = await signupAndLogin(app, 'pr5');
    for (let i = 0; i < 3; i++) expect202(await ask(u.email));
    expect(sent).toHaveLength(3);
    expect202(await ask(u.email));
    expect(sent).toHaveLength(3);
    expect(await tokenRows(u.user_id)).toHaveLength(3);
    // The newest link still works.
    expect((await confirm(tokenOf(sent[2]))).status).toBe(200);
    // An hour later there is room again.
    const later = new Date(Date.now() + 61 * 60_000);
    const spy = jest.spyOn(service(), 'now').mockReturnValue(later);
    try {
      expect202(await ask(u.email));
      expect(sent).toHaveLength(4);
    } finally {
      spy.mockRestore();
    }
  });

  it('P6 a new request makes the older link fail', async () => {
    const u = await signupAndLogin(app, 'pr6');
    const first = await linkFor(u);
    const second = await linkFor(u);
    expect(second).not.toBe(first);
    expectFailed(await confirm(first));
    expect((await confirm(second)).status).toBe(200);
    expect((await login(u.username, NEW_PASSWORD)).status).toBe(201);
  });

  it('P7 an expired link answers 400 (clock pinned)', async () => {
    const u = await signupAndLogin(app, 'pr7');
    const token = await linkFor(u);
    const spy = jest
      .spyOn(service(), 'now')
      .mockReturnValue(new Date(Date.now() + 31 * 60_000));
    try {
      expectFailed(await confirm(token));
    } finally {
      spy.mockRestore();
    }
    // Inside the 30 minutes it still works.
    const inside = jest
      .spyOn(service(), 'now')
      .mockReturnValue(new Date(Date.now() + 29 * 60_000));
    try {
      expect((await confirm(token)).status).toBe(200);
    } finally {
      inside.mockRestore();
    }
  });

  it('P8 a deleted account: confirm answers 400, a request sends nothing', async () => {
    const u = await signupAndLogin(app, 'pr8');
    const token = await linkFor(u);
    const del = await request(server())
      .post('/api/users/me/delete')
      .set(bearer(u))
      .send({ password: u.password });
    expect(del.status).toBe(200);
    expectFailed(await confirm(token));
    expect202(await ask(u.email));
    expect(sent).toEqual([]);
  });

  it('P9 unknown and malformed tokens: the same 400 or a validation 400', async () => {
    expectFailed(await confirm('A'.repeat(43)));
    for (const body of [
      {},
      { token: 'A'.repeat(43) },
      { token: 'A'.repeat(65), newPassword: NEW_PASSWORD },
      { token: 'has spaces and =', newPassword: NEW_PASSWORD },
      { token: 'A'.repeat(43), newPassword: 'short' },
      { token: 'A'.repeat(43), newPassword: 'nonumberhere' },
    ]) {
      const res = await request(server())
        .post('/api/auth/password-reset/confirm')
        .send(body);
      expect(res.status).toBe(400);
      expect(Array.isArray(res.body.message)).toBe(true);
    }
    for (const body of [
      {},
      { email: 'not-an-email' },
      { email: 'a@b.co'.padStart(201, 'x') },
    ]) {
      const res = await request(server())
        .post('/api/auth/password-reset/request')
        .send(body);
      expect(res.status).toBe(400);
      expect(Array.isArray(res.body.message)).toBe(true);
    }
    expect(sent).toEqual([]);
  });

  it('P10 the answer comes before the send; a Brevo failure is still 202', async () => {
    const u = await signupAndLogin(app, 'pr10');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementationOnce(async (url, init) => {
      await gate;
      return original(url, init);
    });
    const res = await request(server())
      .post('/api/auth/password-reset/request')
      .send({ email: u.email });
    expect202(res);
    expect(sent).toEqual([]);
    release();
    await service().settled();
    expect(sent).toHaveLength(1);

    brevoStatus = 500;
    expect202(await ask(u.email));
    expect(sent).toHaveLength(2);
    expect(logs).toContain('reset email failed status=500');
  });

  it('P11 logs carry no address, name, token, link or key', async () => {
    const u = await signupAndLogin(app, 'pr11');
    logs = [];
    const token = await linkFor(u);
    await ask('nobody-at-all@example.com');
    brevoStatus = 401;
    await ask(u.email);
    await confirm(token);
    await confirm(token);
    const all = logs.join('\n');
    expect(all).toContain('reset email sent status=201');
    for (const secret of [
      KEY,
      u.email,
      'nobody-at-all@example.com',
      'Test pr11',
      token,
      createHash('sha256').update(token).digest('hex'),
      'reset-password#',
    ])
      expect(all).not.toContain(secret);
  });

  it('P12 the clean-up deletes links 7 days after they expired', async () => {
    const u = await signupAndLogin(app, 'pr12');
    await linkFor(u);
    const maint = app.get(AuthMaintenanceService);
    expect(
      await maint.cleanupResetTokens(new Date(Date.now() + 6 * 86_400_000)),
    ).toBe(0);
    expect(await tokenRows(u.user_id)).toHaveLength(1);
    expect(
      await maint.cleanupResetTokens(new Date(Date.now() + 8 * 86_400_000)),
    ).toBeGreaterThanOrEqual(1);
    expect(await tokenRows(u.user_id)).toHaveLength(0);
  });

  it('P13 BREVO_SANDBOX=true sends the X-Sib-Sandbox: drop header', async () => {
    const u = await signupAndLogin(app, 'pr13');
    process.env.BREVO_SANDBOX = 'true';
    try {
      expect202(await ask(u.email));
    } finally {
      delete process.env.BREVO_SANDBOX;
    }
    expect(sent).toHaveLength(1);
    expect(sent[0].headers['X-Sib-Sandbox']).toBe('drop');
  });

  it('P14 recovery-code recover still works after the shared helper (FEAT-12a)', async () => {
    const u = await signupAndLogin(app, 'pr14');
    const created = await request(server())
      .post('/api/users/me/recovery-codes')
      .set(bearer(u))
      .send({ currentPassword: u.password });
    expect(created.status).toBe(201);
    const res = await request(server()).post('/api/auth/recover').send({
      identifier: u.email,
      code: created.body.data.codes[0],
      newPassword: NEW_PASSWORD,
    });
    expect(res.body).toEqual({ status: 'success', data: { remaining: 9 } });
    expect((await login(u.username, NEW_PASSWORD)).status).toBe(201);
  });
});

describe('password reset rate limits (FEAT-02a, real limits)', () => {
  const SECRET = 'reset-rate-limit-secret';
  let app: INestApplication;
  const saved: Record<string, string | undefined> = {};
  const attested = (ip: string) => ({
    'X-Internal-Secret': SECRET,
    'X-Client-IP': ip,
  });

  beforeAll(async () => {
    for (const k of [...MAIL_ENV, 'INTERNAL_API_SECRET'])
      saved[k] = process.env[k];
    process.env.INTERNAL_API_SECRET = SECRET;
    process.env.BREVO_API_KEY = KEY;
    process.env.MAIL_FROM_EMAIL = 'sender@example.com';
    jest.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      assertBrevo(url);
      return Promise.resolve(
        new Response('{"messageId":"<x@relay.test>"}', { status: 201 }),
      );
    });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    app = await createTestApp({});
  }, 60000);
  afterAll(async () => {
    await app?.get(PasswordResetService).settled();
    await app?.close();
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('PR1 request: 5 per 15 minutes per attested client, then 429', async () => {
    const post = (ip: string, n: number) =>
      request(app.getHttpServer())
        .post('/api/auth/password-reset/request')
        .set(attested(ip))
        .send({ email: `rl${n}@example.com` });
    for (let i = 0; i < 5; i++)
      expect((await post('198.51.100.40', i)).status).toBe(202);
    const blocked = await post('198.51.100.40', 9);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await post('198.51.100.41', 10)).status).toBe(202);
  });

  it('PR2 confirm: 10 per 15 minutes per attested client, then 429', async () => {
    const post = (ip: string) =>
      request(app.getHttpServer())
        .post('/api/auth/password-reset/confirm')
        .set(attested(ip))
        .send({ token: 'A'.repeat(43), newPassword: NEW_PASSWORD });
    for (let i = 0; i < 10; i++)
      expect((await post('198.51.100.50')).status).toBe(400);
    const blocked = await post('198.51.100.50');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await post('198.51.100.51')).status).toBe(400);
  });
});
