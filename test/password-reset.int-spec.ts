/**
 * FEAT-01a: POST /api/auth/password/forgot and /reset against the test
 * database. Emails go to LogMailer (no BREVO_API_KEY in tests).
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { signupAndLogin } from './int-auth';
import { queryDb } from './int-db';
import { Mailer } from '../src/mail/mailer';
import { LogMailer } from '../src/mail/log.mailer';
import { RESET_REQUESTED_MESSAGE } from '../src/user/password-reset/password-reset.controller';
import { RESET_LINK_INVALID } from '../src/user/password-reset/password-reset.service';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('password reset (FEAT-01a)', () => {
  let app: INestApplication;
  let mail: LogMailer;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
    mail = app.get<LogMailer>(Mailer);
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });

  const forgot = (email: unknown) =>
    request(server()).post('/api/auth/password/forgot').send({ email });
  const reset = (token: unknown, newPassword: unknown) =>
    request(server())
      .post('/api/auth/password/reset')
      .send({ token, newPassword });
  const login = (username: string, password: string) =>
    request(server())
      .post('/api/user/loginUsername')
      .send({ username, password });
  /** The token from the newest email to `to`. */
  const tokenFor = (to: string): string => {
    const m = [...mail.sent].reverse().find((x) => x.to === to);
    const match = m?.text.match(/#token=([^\s]+)/);
    if (!match) throw new Error('no reset email');
    return decodeURIComponent(match[1]);
  };

  it('PR1 known and unknown emails get the same 202 answer; only the known one gets mail', async () => {
    const u = await signupAndLogin(app, 'reset1');
    const before = mail.sent.length;
    const known = await forgot(u.email.toUpperCase());
    const unknown = await forgot('nobody@example.com');
    await settle();
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(known.body).toEqual({
      status: 'success',
      message: RESET_REQUESTED_MESSAGE,
    });
    expect(mail.sent.length).toBe(before + 1);
    expect(mail.sent[mail.sent.length - 1].to).toBe(u.email);
  });

  it('PR2 a reset sets the password, ends every session, and the link works once', async () => {
    const u = await signupAndLogin(app, 'reset2');
    await forgot(u.email);
    await settle();
    const token = tokenFor(u.email);

    const res = await reset(token, 'newpass99');
    expect(res.status).toBe(200);
    expect(typeof res.body.data.passwordChangedAt).toBe('string');

    expect((await login(u.username, 'newpass99')).status).toBe(201);
    expect((await login(u.username, u.password)).status).toBe(401);
    const refreshed = await request(server())
      .post('/api/auth/refresh')
      .send({ refreshToken: u.refresh });
    expect(refreshed.status).toBe(401);

    const again = await reset(token, 'another99');
    expect(again.status).toBe(400);
    expect(again.body.message).toBe(RESET_LINK_INVALID);
    await settle();
    expect(mail.sent[mail.sent.length - 1].subject).toBe(
      'Your Get It Done password was changed',
    );
  });

  it('PR3 a newer link replaces the older one', async () => {
    const u = await signupAndLogin(app, 'reset3');
    await forgot(u.email);
    await settle();
    const first = tokenFor(u.email);
    await forgot(u.email);
    await settle();
    const second = tokenFor(u.email);
    expect(second).not.toBe(first);
    expect((await reset(first, 'newpass99')).status).toBe(400);
    expect((await reset(second, 'newpass99')).status).toBe(200);
  });

  it('PR4 an expired, malformed or tampered link is the same 400', async () => {
    const u = await signupAndLogin(app, 'reset4');
    await forgot(u.email);
    await settle();
    const token = tokenFor(u.email);
    const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    for (const bad of ['nope', tampered]) {
      const r = await reset(bad, 'newpass99');
      expect(r.status).toBe(400);
      expect(r.body.message).toBe(RESET_LINK_INVALID);
    }
    await q(
      `UPDATE "password_reset_tokens" SET "expires_at" = now() - interval '1 minute' WHERE "user_id" = $1`,
      [u.user_id],
    );
    expect((await reset(token, 'newpass99')).body.message).toBe(
      RESET_LINK_INVALID,
    );
  });

  it('PR5 the new password follows the signup rules', async () => {
    const u = await signupAndLogin(app, 'reset5');
    await forgot(u.email);
    await settle();
    const r = await reset(tokenFor(u.email), 'nodigits');
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body.message)).toContain(
      'newPassword must contain a number',
    );
  });

  it('PR6 more than 3 requests an hour send nothing more, with the same answer', async () => {
    const u = await signupAndLogin(app, 'reset6');
    const before = mail.sent.filter((m) => m.to === u.email).length;
    for (let i = 0; i < 5; i++) {
      const r = await forgot(u.email);
      expect(r.status).toBe(202);
    }
    await settle();
    expect(mail.sent.filter((m) => m.to === u.email).length - before).toBe(3);
  });

  it('PR7 a deleted account gets no email', async () => {
    const u = await signupAndLogin(app, 'reset7');
    await q(`UPDATE "users" SET "deletedAt" = now() WHERE "user_id" = $1`, [
      u.user_id,
    ]);
    const before = mail.sent.length;
    expect((await forgot(u.email)).status).toBe(202);
    await settle();
    expect(mail.sent.length).toBe(before);
  });

  it('PR8 no token, hash or address in the stored row beyond the hash and prefix', async () => {
    const u = await signupAndLogin(app, 'reset8');
    await forgot(u.email);
    await settle();
    const token = tokenFor(u.email);
    const rows = await q(
      `SELECT "prefix", "secret_hash" FROM "password_reset_tokens" WHERE "user_id" = $1`,
      [u.user_id],
    );
    expect(rows).toHaveLength(1);
    expect(token).toContain(rows[0].prefix);
    expect(token).not.toContain(rows[0].secret_hash);
  });
});
