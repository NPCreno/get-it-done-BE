/**
 * FEAT-13a: email verification. Signup queues one confirmation email (after
 * the answer); GET /api/users/me/email-verification reports it; POST
 * .../resend makes a new link (3 an hour per account, 429 + Retry-After
 * past that); POST /api/auth/verify-email confirms once (a second click on
 * the used link of a confirmed account answers alreadyVerified). Brevo is
 * NEVER called: global fetch is mocked for the whole file and refuses any
 * other URL.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { createHash } from 'crypto';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { EmailVerificationService } from '../src/user/email-verification.service';
import { AuthMaintenanceService } from '../src/auth/auth-maintenance.service';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

const BREVO = 'https://api.brevo.com/v3/smtp/email';
const KEY = 'test-only-not-a-brevo-key';
const SENT = 'A new confirmation link is on its way. Check your inbox.';
const ALREADY = 'Your email is already confirmed.';
const CAPPED = "You've asked for 3 links this hour. Try again later.";
const UNAVAILABLE = "Email confirmation isn't available right now.";
const FAILED =
  'This confirmation link is invalid or has expired. Sign in and ask for a new one.';
const MAIL_ENV = [
  'BREVO_API_KEY',
  'MAIL_FROM_EMAIL',
  'MAIL_FROM_NAME',
  'BREVO_SANDBOX',
] as const;

interface SentMail {
  body: {
    to: { email: string; name: string }[];
    subject: string;
    htmlContent: string;
    textContent: string;
    tags: string[];
  };
}

const urlOf = (input: string | URL | Request): string =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

const tokenOf = (mail: SentMail): string => {
  const m = /#token=([A-Za-z0-9_-]+)/.exec(mail.body.textContent);
  if (!m) throw new Error('no token in the email');
  return m[1];
};

describe('email verification (FEAT-13a)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();
  const saved: Record<string, string | undefined> = {};
  let sent: SentMail[] = [];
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
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      if (urlOf(url) !== BREVO)
        throw new Error(`unexpected fetch ${urlOf(url)}`);
      sent.push({ body: JSON.parse(init!.body as string) });
      return Promise.resolve(
        new Response(JSON.stringify({ messageId: `<m${sent.length}@t>` }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    for (const level of ['log', 'warn', 'error'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logs.push(args.map(String).join(' '));
        });
    app = await createTestApp();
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
    mailOn();
  });

  const service = () => app.get(EmailVerificationService);
  const signup = async (name: string) => {
    const u = await signupAndLogin(app, name);
    await service().settled();
    return u;
  };
  const status = (u: TestUser) =>
    request(server()).get('/api/users/me/email-verification').set(bearer(u));
  const resend = async (u: TestUser) => {
    const res = await request(server())
      .post('/api/users/me/email-verification/resend')
      .set(bearer(u));
    await service().settled();
    return res;
  };
  const confirm = (token: string) =>
    request(server()).post('/api/auth/verify-email').send({ token });
  const tokenRows = (userId: string) =>
    q(
      `SELECT "tokenHash", "usedAt", "expiresAt", "createdAt"
         FROM email_verification_tokens WHERE user_id = $1 ORDER BY "createdAt"`,
      [userId],
    );
  const verifiedAt = async (userId: string) =>
    (
      await q(`SELECT "emailVerifiedAt" FROM users WHERE user_id = $1`, [
        userId,
      ])
    )[0].emailVerifiedAt as Date | null;
  const expectFailed = (res: request.Response) => {
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      statusCode: 400,
      message: FAILED,
      error: 'Bad Request',
    });
  };

  it('V1 signup sends one confirmation email; the link confirms the email', async () => {
    const u = await signup('ev1');
    expect(sent).toHaveLength(1);
    const mail = sent[0];
    expect(mail.body.to).toEqual([{ email: u.email, name: 'Test ev1' }]);
    expect(mail.body.subject).toBe('Confirm your Get It Done email');
    expect(mail.body.tags).toEqual(['email-verification']);
    expect(mail.body.textContent).toContain('Hi Test,');
    const token = tokenOf(mail);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mail.body.textContent).toContain(
      `http://localhost:3000/verify-email#token=${token}`,
    );
    const rows = await tokenRows(u.user_id);
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(
      new Date(rows[0].expiresAt).getTime() -
        new Date(rows[0].createdAt).getTime(),
    ).toBe(24 * 3_600_000);

    expect((await status(u)).body).toEqual({
      status: 'success',
      data: { verified: false, emailEnabled: true },
    });
    expect(await verifiedAt(u.user_id)).toBeNull();

    const ok = await confirm(token);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      status: 'success',
      data: { alreadyVerified: false },
    });
    expect(await verifiedAt(u.user_id)).not.toBeNull();
    expect((await status(u)).body.data.verified).toBe(true);
    expect((await tokenRows(u.user_id))[0].usedAt).not.toBeNull();
  });

  it('V2 a second click on the used link answers alreadyVerified; a bad token is 400', async () => {
    await signup('ev2');
    const token = tokenOf(sent[0]);
    expect((await confirm(token)).status).toBe(200);
    const again = await confirm(token);
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual({ alreadyVerified: true });
    expectFailed(await confirm('A'.repeat(43)));
    expect((await confirm('not a token!')).status).toBe(400);
  });

  it('V3 resend makes a new link and ends the older one; verified answers alreadyVerified', async () => {
    const u = await signup('ev3');
    const first = tokenOf(sent[0]);
    sent = [];
    const res = await resend(u);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      status: 'success',
      message: SENT,
      data: { alreadyVerified: false },
    });
    expect(sent).toHaveLength(1);
    const second = tokenOf(sent[0]);
    expect(second).not.toBe(first);
    expectFailed(await confirm(first));
    expect((await confirm(second)).status).toBe(200);

    sent = [];
    const done = await resend(u);
    expect(done.status).toBe(202);
    expect(done.body).toEqual({
      status: 'success',
      message: ALREADY,
      data: { alreadyVerified: true },
    });
    expect(sent).toEqual([]);
  });

  it('V4 three links an hour (signup counts); the fourth is 429 with Retry-After', async () => {
    const u = await signup('ev4');
    expect((await resend(u)).status).toBe(202);
    expect((await resend(u)).status).toBe(202);
    sent = [];
    const capped = await resend(u);
    expect(capped.status).toBe(429);
    expect(capped.body).toEqual({ statusCode: 429, message: CAPPED });
    const after = Number(capped.headers['retry-after']);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThanOrEqual(3600);
    expect(sent).toEqual([]);
    expect(await tokenRows(u.user_id)).toHaveLength(3);

    // An hour later the cap is free again.
    const later = new Date(Date.now() + 3_600_000 + 1000);
    const spy = jest.spyOn(service(), 'now').mockReturnValue(later);
    try {
      expect((await resend(u)).status).toBe(202);
    } finally {
      spy.mockRestore();
    }
  });

  it('V5 an expired link fails; email off: no send on signup, resend is 503', async () => {
    const u = await signup('ev5');
    const token = tokenOf(sent[0]);
    const later = new Date(Date.now() + 24 * 3_600_000 + 1000);
    const spy = jest.spyOn(service(), 'now').mockReturnValue(later);
    try {
      expectFailed(await confirm(token));
    } finally {
      spy.mockRestore();
    }
    expect(await verifiedAt(u.user_id)).toBeNull();

    delete process.env.MAIL_FROM_EMAIL;
    sent = [];
    const off = await signup('ev5b');
    expect(sent).toEqual([]);
    expect(await tokenRows(off.user_id)).toEqual([]);
    expect((await status(off)).body.data).toEqual({
      verified: false,
      emailEnabled: false,
    });
    const r = await resend(off);
    expect(r.status).toBe(503);
    expect(r.body.message).toBe(UNAVAILABLE);
  });

  it('V6 a failed send never fails the signup; status and resend need a token', async () => {
    const spy = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network down'));
    const u = await signup('ev6');
    expect(u.user_id).toBeTruthy();
    expect(spy).toHaveBeenCalled();
    expect(
      logs.some((l) => l.includes('verify email failed status=network')),
    ).toBe(true);
    expect(
      (await request(server()).get('/api/users/me/email-verification')).status,
    ).toBe(401);
    expect(
      (await request(server()).post('/api/users/me/email-verification/resend'))
        .status,
    ).toBe(401);
  });

  it('V7 a deleted account cannot confirm; nothing logs the token, link or address', async () => {
    const u = await signup('ev7');
    const token = tokenOf(sent[0]);
    await q(`UPDATE users SET "deletedAt" = now() WHERE user_id = $1`, [
      u.user_id,
    ]);
    expectFailed(await confirm(token));
    const all = logs.join('\n');
    expect(all).not.toContain(token);
    expect(all).not.toContain(u.email);
    expect(all).not.toContain('verify-email#');
  });

  it('V8 the clean-up deletes links that expired over 7 days ago', async () => {
    const u = await signup('ev8');
    await q(
      `UPDATE email_verification_tokens SET "expiresAt" = now() - interval '8 days'
        WHERE user_id = $1`,
      [u.user_id],
    );
    const removed = await app
      .get(AuthMaintenanceService)
      .cleanupVerificationTokens();
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await tokenRows(u.user_id)).toEqual([]);
  });
});
