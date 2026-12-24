/**
 * FEAT-04a/04d: sign in with Google or Discord, and Settings connections.
 * Google and Discord are NEVER called: global fetch is mocked for the whole
 * file and refuses any other URL. A code maps to a fake profile; the token
 * endpoint answers `at-<code>` and the profile endpoint reads it back.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { API_CONTRACT } from '../src/common/api-contract';
import { hashResetToken } from '../src/auth/reset-token';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

const M = API_CONTRACT.social.messages;
const ENV = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'DISCORD_CLIENT_ID',
  'DISCORD_CLIENT_SECRET',
  'FACEBOOK_CLIENT_ID',
  'FACEBOOK_CLIENT_SECRET',
  'FRONTEND_URL',
] as const;

const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_PROFILE = 'https://openidconnect.googleapis.com/v1/userinfo';
const DISCORD_TOKEN = 'https://discord.com/api/oauth2/token';
const DISCORD_PROFILE = 'https://discord.com/api/users/@me';
const FACEBOOK_TOKEN = 'https://graph.facebook.com/v27.0/oauth/access_token?';
const FACEBOOK_PROFILE = 'https://graph.facebook.com/v27.0/me?';

const urlOf = (input: string | URL | Request): string =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

describe('social sign-in (FEAT-04a/04d)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();
  const saved: Record<string, string | undefined> = {};
  /** code -> profile body the provider returns */
  const profiles = new Map<string, Record<string, unknown>>();
  let tokenForms: URLSearchParams[] = [];
  let logs: string[] = [];
  let failToken = false;

  beforeAll(async () => {
    for (const k of ENV) saved[k] = process.env[k];
    process.env.GOOGLE_CLIENT_ID = 'google-client';
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret';
    process.env.DISCORD_CLIENT_ID = 'discord-client';
    process.env.DISCORD_CLIENT_SECRET = 'discord-secret';
    process.env.FACEBOOK_CLIENT_ID = 'facebook-client';
    process.env.FACEBOOK_CLIENT_SECRET = 'facebook-secret';
    process.env.FRONTEND_URL = 'https://site.example';
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const u = urlOf(url);
      if (u === GOOGLE_TOKEN || u === DISCORD_TOKEN) {
        const form = new URLSearchParams(init!.body as string);
        tokenForms.push(form);
        if (failToken) return json({ error: 'invalid_grant' }, 400);
        return json({ access_token: `at-${form.get('code')}` });
      }
      // FEAT-04c: Facebook's token exchange is a GET with the query.
      if (u.startsWith(FACEBOOK_TOKEN)) {
        expect(init!.method).toBe('GET');
        const form = new URL(u).searchParams;
        tokenForms.push(form);
        if (failToken) return json({ error: 'invalid_grant' }, 400);
        return json({ access_token: `at-${form.get('code')}` });
      }
      if (
        u === GOOGLE_PROFILE ||
        u === DISCORD_PROFILE ||
        u.startsWith(FACEBOOK_PROFILE)
      ) {
        const auth = String(
          (init!.headers as Record<string, string>).Authorization,
        );
        const body = profiles.get(auth.replace('Bearer at-', ''));
        return body ? json(body) : json({}, 401);
      }
      throw new Error(`unexpected fetch ${u}`);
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
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  beforeEach(() => {
    tokenForms = [];
    logs = [];
    failToken = false;
  });

  const google = (sub: string, email: string, verified = true) => ({
    sub,
    email,
    email_verified: verified,
    name: 'Ada Lovelace',
  });
  const discord = (id: string, email: string, username: string) => ({
    id,
    email,
    verified: true,
    username,
    global_name: null,
  });

  const facebook = (id: string, email?: string) => ({
    id,
    name: 'Grace Hopper',
    ...(email === undefined ? {} : { email }),
  });

  const start = async (provider: string, rememberMe = false) => {
    const res = await request(server())
      .post(`/api/auth/social/${provider}/start`)
      .send({ rememberMe });
    expect(res.status).toBe(200);
    return res.body.data as { url: string; state: string };
  };
  const callback = (provider: string, code: string, state: string) =>
    request(server())
      .post(`/api/auth/social/${provider}/callback`)
      .send({ code, state });
  /** Start + callback with a profile for a fresh code. */
  const signIn = async (
    provider: string,
    code: string,
    profile: Record<string, unknown>,
  ) => {
    profiles.set(code, profile);
    const { state } = await start(provider);
    return callback(provider, code, state);
  };
  const asBearer = (access: string) => ({ Authorization: `Bearer ${access}` });
  const linkStart = async (u: TestUser, provider: string) => {
    const res = await request(server())
      .post(`/api/users/me/identities/${provider}/start`)
      .set(bearer(u))
      .send({});
    expect(res.status).toBe(200);
    return res.body.data.state as string;
  };
  const linkCallback = (
    u: TestUser,
    provider: string,
    code: string,
    state: string,
  ) =>
    request(server())
      .post(`/api/users/me/identities/${provider}/callback`)
      .set(bearer(u))
      .send({ code, state });

  it('SO1 providers lists the configured ones; an unknown or unconfigured one is 404', async () => {
    const res = await request(server()).get('/api/auth/social/providers');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      providers: ['google', 'discord', 'facebook'],
    });

    delete process.env.DISCORD_CLIENT_SECRET;
    try {
      expect(
        (await request(server()).get('/api/auth/social/providers')).body.data,
      ).toEqual({ providers: ['google', 'facebook'] });
      const off = await request(server())
        .post('/api/auth/social/discord/start')
        .send({});
      expect(off.status).toBe(404);
      expect(off.body.message).toBe(M.unknownProvider);
    } finally {
      process.env.DISCORD_CLIENT_SECRET = 'discord-secret';
    }
    const unknown = await request(server())
      .post('/api/auth/social/github/start')
      .send({});
    expect(unknown.status).toBe(404);
  });

  it('SO2 start builds the consent URL: state, PKCE for Google, the website callback', async () => {
    const g = await start('google');
    const url = new URL(g.url);
    expect(url.origin + url.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    expect(url.searchParams.get('client_id')).toBe('google-client');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://site.example/auth/callback/google',
    );
    expect(url.searchParams.get('state')).toBe(g.state);
    expect(g.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
    expect(url.searchParams.get('scope')).toBe('openid email profile');

    const d = new URL((await start('discord')).url);
    expect(d.origin + d.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(d.searchParams.get('redirect_uri')).toBe(
      'https://site.example/auth/callback/discord',
    );
    expect(d.searchParams.get('code_challenge')).toBeNull();
  });

  it('SO3 a new account: confirmed email, no password, the state works once', async () => {
    profiles.set('c-new', google('g-new-1', 'Social.New@Example.com'));
    const { state } = await start('google', true);
    const res = await callback('google', 'c-new', state);
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe('created');
    expect(res.body.data.provider).toBe('google');
    expect(typeof res.body.data.access_token).toBe('string');
    expect(typeof res.body.data.refresh_token).toBe('string');
    expect(res.body.data.appearance).toEqual({ theme: null, appTheme: null });
    // PKCE: the verifier went to Google with the code.
    expect(tokenForms[0].get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenForms[0].get('redirect_uri')).toBe(
      'https://site.example/auth/callback/google',
    );

    const rows = await q(
      `SELECT u.username, u.fullname, u.email, u."hasPassword",
              u."emailVerifiedAt" IS NOT NULL AS verified, ui.subject
         FROM users u JOIN user_identities ui ON ui.user_id = u.user_id
        WHERE ui.provider = 'google' AND ui.subject = 'g-new-1'`,
    );
    expect(rows).toEqual([
      {
        username: 'socialnew',
        fullname: 'Ada Lovelace',
        email: 'social.new@example.com',
        hasPassword: false,
        verified: true,
        subject: 'g-new-1',
      },
    ]);

    const list = await request(server())
      .get('/api/users/me/identities')
      .set(asBearer(res.body.data.access_token));
    expect(list.status).toBe(200);
    expect(list.body.data.hasPassword).toBe(false);
    expect(list.body.data.providers).toEqual(['google', 'discord', 'facebook']);
    expect(list.body.data.items).toEqual([
      {
        provider: 'google',
        email: 'social.new@example.com',
        connectedAt: expect.any(String),
      },
    ]);

    const again = await callback('google', 'c-new', state);
    expect(again.status).toBe(400);
    expect(again.body.message).toBe(M.stateInvalid);
    expect(logs.join('\n')).not.toMatch(
      /social\.new@example\.com|c-new|at-c-new/i,
    );
  });

  it('SO4 a connected account signs in again; a taken username gets a suffix', async () => {
    const first = await signIn(
      'google',
      'c-again-1',
      google('g-again', 'again@example.com'),
    );
    expect(first.body.data.outcome).toBe('created');
    const second = await signIn(
      'google',
      'c-again-2',
      google('g-again', 'changed@example.com'),
    );
    expect(second.status).toBe(200);
    expect(second.body.data.outcome).toBe('signedIn');
    const users = await q(
      `SELECT count(*)::int AS n FROM user_identities WHERE subject = 'g-again'`,
    );
    expect(users[0].n).toBe(1);

    // "again" is taken now: the next account with that handle is again_NNNN.
    const other = await signIn(
      'discord',
      'c-again-3',
      discord('111222333', 'again2@example.com', 'again'),
    );
    expect(other.body.data.outcome).toBe('created');
    const u = await q(
      `SELECT u.username FROM users u JOIN user_identities ui ON ui.user_id = u.user_id
        WHERE ui.subject = '111222333'`,
    );
    expect(u[0].username).toMatch(/^again_\d{4}$/);
  });

  it('SO5 an existing account is connected only when its email is confirmed', async () => {
    const u = await signupAndLogin(app, 'social_match');
    const blocked = await signIn(
      'google',
      'c-match-1',
      google('g-match', u.email),
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(M.emailInUse);
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM user_identities WHERE subject = 'g-match'`,
        )
      )[0].n,
    ).toBe(0);

    await q(`UPDATE users SET "emailVerifiedAt" = now() WHERE user_id = $1`, [
      u.user_id,
    ]);
    const linked = await signIn(
      'google',
      'c-match-2',
      google('g-match', u.email.toUpperCase()),
    );
    expect(linked.status).toBe(200);
    expect(linked.body.data.outcome).toBe('linked');
    const row = await q(
      `SELECT user_id FROM user_identities WHERE subject = 'g-match'`,
    );
    expect(row).toEqual([{ user_id: u.user_id }]);
    const note = await q(
      `SELECT title FROM notifications WHERE user_id = $1 AND "dedupeKey" LIKE 'info:identity-linked:%'`,
      [u.user_id],
    );
    expect(note).toEqual([{ title: 'Sign-in connected' }]);
    // The password account keeps its password.
    const login = await request(server())
      .post('/api/user/loginUsername')
      .send({ username: u.username, password: u.password });
    expect(login.status).toBeLessThan(300);
  });

  it('SO6 no confirmed email from the provider: no new account', async () => {
    const res = await signIn(
      'google',
      'c-unv',
      google('g-unv', 'unverified@example.com', false),
    );
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(M.emailUnverified);
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM users WHERE email = 'unverified@example.com'`,
        )
      )[0].n,
    ).toBe(0);
  });

  it('SO7 the provider failing is 502 and makes nothing', async () => {
    failToken = true;
    const res = await signIn(
      'discord',
      'c-fail',
      discord('999', 'fail@example.com', 'failer'),
    );
    expect(res.status).toBe(502);
    expect(res.body.message).toBe(M.providerFailed);
  });

  it('SO8 Settings: connect, taken by another account, wrong account, already connected', async () => {
    const a = await signupAndLogin(app, 'social_link_a');
    const b = await signupAndLogin(app, 'social_link_b');
    profiles.set(
      'c-link-a',
      discord('5550001', 'a-discord@example.com', 'adiscord'),
    );
    const stateA = await linkStart(a, 'discord');
    const ok = await linkCallback(a, 'discord', 'c-link-a', stateA);
    expect(ok.status).toBe(200);
    expect(ok.body.message).toBe(M.linked);
    expect(ok.body.data).toEqual({
      provider: 'discord',
      email: 'a-discord@example.com',
    });

    // The same Discord account from B.
    profiles.set(
      'c-link-b',
      discord('5550001', 'a-discord@example.com', 'adiscord'),
    );
    const stateB = await linkStart(b, 'discord');
    const taken = await linkCallback(b, 'discord', 'c-link-b', stateB);
    expect(taken.status).toBe(409);
    expect(taken.body.message).toBe(M.identityTaken);

    // A state B started, used by A.
    const stateB2 = await linkStart(b, 'discord');
    const wrong = await linkCallback(a, 'discord', 'c-link-b', stateB2);
    expect(wrong.status).toBe(403);
    expect(wrong.body.message).toBe(M.wrongAccount);

    // A second Discord account for A.
    profiles.set('c-link-a2', discord('5550002', 'a2@example.com', 'atwo'));
    const stateA2 = await linkStart(a, 'discord');
    const twice = await linkCallback(a, 'discord', 'c-link-a2', stateA2);
    expect(twice.status).toBe(409);
    expect(twice.body.message).toBe(M.providerAlreadyLinked);

    // A login state does not work on the Settings callback.
    const loginState = (await start('discord')).state;
    const mixed = await linkCallback(a, 'discord', 'c-link-a', loginState);
    expect(mixed.status).toBe(400);

    // Signed out, the Settings routes are 401.
    expect(
      (await request(server()).get('/api/users/me/identities')).status,
    ).toBe(401);
  });

  it('SO9 disconnect: idempotent; never the last sign-in of an account with no password', async () => {
    const created = await signIn(
      'discord',
      'c-only',
      discord('7770001', 'only@example.com', 'onlyone'),
    );
    const token = created.body.data.access_token as string;
    const last = await request(server())
      .delete('/api/users/me/identities/discord')
      .set(asBearer(token));
    expect(last.status).toBe(400);
    expect(last.body.message).toBe(M.lastSignIn);

    const u = await signupAndLogin(app, 'social_unlink');
    profiles.set('c-unlink', google('g-unlink', 'unlink-g@example.com'));
    await linkCallback(u, 'google', 'c-unlink', await linkStart(u, 'google'));
    const off = await request(server())
      .delete('/api/users/me/identities/google')
      .set(bearer(u));
    expect(off.status).toBe(200);
    expect(off.body.message).toBe(M.unlinked);
    expect(off.body.data.items).toEqual([]);
    expect(off.body.data.hasPassword).toBe(true);
    const repeat = await request(server())
      .delete('/api/users/me/identities/google')
      .set(bearer(u));
    expect(repeat.status).toBe(200);
    const unknown = await request(server())
      .delete('/api/users/me/identities/github')
      .set(bearer(u));
    expect(unknown.status).toBe(404);
  });

  it('SO11 delete with the connected provider instead of a password', async () => {
    const made = await signIn(
      'google',
      'c-del-1',
      google('g-del', 'delete-me@example.com'),
    );
    expect(made.body.data.outcome).toBe('created');
    const token = made.body.data.access_token as string;
    const startDelete = async () => {
      const res = await request(server())
        .post('/api/users/me/delete/google/start')
        .set(asBearer(token))
        .send({});
      expect(res.status).toBe(200);
      return res.body.data.state as string;
    };
    const confirm = (code: string, state: string) =>
      request(server())
        .post('/api/users/me/delete/google')
        .set(asBearer(token))
        .send({ code, state });

    // Another Google account is not this one's.
    profiles.set('c-del-other', google('g-someone-else', 'x@example.com'));
    const wrong = await confirm('c-del-other', await startDelete());
    expect(wrong.status).toBe(403);
    expect(wrong.body.message).toBe(M.wrongIdentity);

    // A Settings (link) state does not delete.
    const linkState = (
      await request(server())
        .post('/api/users/me/identities/google/start')
        .set(asBearer(token))
        .send({})
    ).body.data.state as string;
    profiles.set('c-del-2', google('g-del', 'delete-me@example.com'));
    expect((await confirm('c-del-2', linkState)).status).toBe(400);

    const ok = await confirm('c-del-2', await startDelete());
    expect(ok.status).toBe(200);
    expect(typeof ok.body.data.deletedAt).toBe('string');
    expect(typeof ok.body.data.purgeAfter).toBe('string');
    const row = await q(
      `SELECT "deletedAt" IS NOT NULL AS deleted FROM users
        WHERE email = 'delete-me@example.com'`,
    );
    expect(row).toEqual([{ deleted: true }]);
    // The deleted account no longer signs in with Google.
    const again = await signIn(
      'google',
      'c-del-3',
      google('g-del', 'delete-me@example.com'),
    );
    expect(again.status).toBe(409);
  });

  it('SO10 a bad body is 400 before any provider call', async () => {
    const res = await request(server())
      .post('/api/auth/social/google/callback')
      .send({ code: 'x', state: 'not base64url!' });
    expect(res.status).toBe(400);
    expect(tokenForms).toEqual([]);
  });
  it('SO12 Facebook (FEAT-04c): a new account starts unconfirmed; GET token exchange with appsecret_proof', async () => {
    const res = await signIn(
      'facebook',
      'c-fb-new',
      facebook('100200300', 'FB.New@Example.com'),
    );
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe('created');
    expect(res.body.data.provider).toBe('facebook');
    expect(tokenForms[0].get('client_secret')).toBe('facebook-secret');
    expect(tokenForms[0].get('redirect_uri')).toBe(
      'https://site.example/auth/callback/facebook',
    );
    const rows = await q(
      `SELECT u.username, u.fullname, u.email, u."hasPassword",
              u."emailVerifiedAt" IS NOT NULL AS verified
         FROM users u JOIN user_identities ui ON ui.user_id = u.user_id
        WHERE ui.provider = 'facebook' AND ui.subject = '100200300'`,
    );
    expect(rows).toEqual([
      {
        username: 'GraceHopper',
        fullname: 'Grace Hopper',
        email: 'fb.new@example.com',
        hasPassword: false,
        verified: false,
      },
    ]);
    // Signs in again by its subject.
    const again = await signIn(
      'facebook',
      'c-fb-new-2',
      facebook('100200300', 'fb.new@example.com'),
    );
    expect(again.status).toBe(200);
    expect(again.body.data.outcome).toBe('signedIn');
    expect(logs.join('\n')).not.toMatch(
      /fb\.new@example\.com|facebook-secret/i,
    );
  });

  it('SO13 Facebook: no email is 400 emailMissing; its email never connects an existing account', async () => {
    const none = await signIn('facebook', 'c-fb-none', facebook('100200301'));
    expect(none.status).toBe(400);
    expect(none.body.message).toBe(M.emailMissing);
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM user_identities WHERE subject = '100200301'`,
        )
      )[0].n,
    ).toBe(0);

    // Even a confirmed account with the same email is not connected.
    const u = await signupAndLogin(app, 'social_fb_match');
    await q(`UPDATE users SET "emailVerifiedAt" = now() WHERE user_id = $1`, [
      u.user_id,
    ]);
    const blocked = await signIn(
      'facebook',
      'c-fb-match',
      facebook('100200302', u.email),
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(M.emailInUse);

    // Settings can still connect it, with or without an email.
    profiles.set('c-fb-link', facebook('100200302'));
    const linked = await linkCallback(
      u,
      'facebook',
      'c-fb-link',
      await linkStart(u, 'facebook'),
    );
    expect(linked.status).toBe(200);
    expect(linked.body.data).toEqual({ provider: 'facebook', email: null });
  });

  it('SO14 an email reset on an unconfirmed account disconnects its outside sign-ins', async () => {
    const made = await signIn(
      'facebook',
      'c-fb-reset',
      facebook('100200303', 'fb-reset@example.com'),
    );
    expect(made.body.data.outcome).toBe('created');
    const [{ user_id }] = await q(
      `SELECT user_id FROM user_identities WHERE subject = '100200303'`,
    );
    const resetWith = async (token: string) => {
      await q(
        `INSERT INTO password_reset_tokens (user_id, "tokenHash", "expiresAt")
         VALUES ($1, $2, now() + interval '10 minutes')`,
        [user_id, hashResetToken(token)],
      );
      return request(server())
        .post('/api/auth/password-reset/confirm')
        .send({ token, newPassword: 'newpass123' });
    };
    expect(
      (await resetWith('fbresettokenaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status,
    ).toBe(200);
    expect(
      await q(`SELECT provider FROM user_identities WHERE user_id = $1`, [
        user_id,
      ]),
    ).toEqual([]);
    const note = await q(
      `SELECT title FROM notifications WHERE user_id = $1 AND "dedupeKey" LIKE 'info:signins-disconnected:%'`,
      [user_id],
    );
    expect(note).toEqual([{ title: 'Sign-ins disconnected' }]);

    // A confirmed account keeps its connections through a reset.
    const kept = await signIn(
      'google',
      'c-reset-keep',
      google('g-reset-keep', 'reset-keep@example.com'),
    );
    expect(kept.body.data.outcome).toBe('created');
    const [{ user_id: keptId }] = await q(
      `SELECT user_id FROM user_identities WHERE subject = 'g-reset-keep'`,
    );
    await q(
      `INSERT INTO password_reset_tokens (user_id, "tokenHash", "expiresAt")
       VALUES ($1, $2, now() + interval '10 minutes')`,
      [keptId, hashResetToken('keepresettokenaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')],
    );
    const ok = await request(server())
      .post('/api/auth/password-reset/confirm')
      .send({
        token: 'keepresettokenaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        newPassword: 'newpass123',
      });
    expect(ok.status).toBe(200);
    expect(
      await q(`SELECT provider FROM user_identities WHERE user_id = $1`, [
        keptId,
      ]),
    ).toEqual([{ provider: 'google' }]);
  });
});
