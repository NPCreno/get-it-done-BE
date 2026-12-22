/**
 * OPS-03: two production facts, pinned so they stay true.
 *  1. Every public auth route and every password-checking route carries
 *     @RateLimit (group metadata plus AuthThrottlerGuard). There is no global
 *     guard, so a route that loses its decorator would silently be unlimited.
 *  2. bcrypt 6 logs in users whose stored hash was made by bcrypt 5.1.1 (the
 *     fixed hashes of src/auth/bcrypt-compat.spec.ts), through the real
 *     loginEmail and loginUsername routes, not only bcrypt.compare.
 */
import './int-env';
import { INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import request from 'supertest';
import { createTestApp } from './int-app';
import { API_TEST_DB, BASE_URL } from './int-env';
import { queryDb } from './int-db';
import { RATE_LIMIT_GROUP } from '../src/auth/rate-limit/rate-limit.decorator';
import { AuthThrottlerGuard } from '../src/auth/rate-limit/auth-throttler.guard';
import { UserController } from '../src/user/user.controller';
import { RecoveryController } from '../src/user/recovery.controller';
import { PasswordResetController } from '../src/user/password-reset.controller';
import { AccountController } from '../src/user/account.controller';
import { AuthController } from '../src/auth/auth.controller';
import { OAuthPublicController } from '../src/oauth/oauth-public.controller';
import { OAuthApiController } from '../src/oauth/oauth-api.controller';
import { TokensController } from '../src/tokens/tokens.controller';
import { McpController } from '../src/mcp/mcp.controller';

// Made once by bcrypt 5.1.1 (same strings as bcrypt-compat.spec.ts).
const PW_2B = 'Passw0rd1';
const HASH_2B_COST_12 =
  '$2b$12$F10/NKvOHM7o5ylyzgd6WOiTTRwhUyc1siKzqnJzSKLuHT6vzJ/V6';
const PW_2A = 'abc123';
const HASH_2A_COST_10 =
  '$2a$10$Jnng5lnUQa1a60eTpAoG5OhsHAMSAMyClyiJfmw1.gbNKfzTrBOP6';

type Ctor = { prototype: object; name: string };
const ROUTES: [Ctor, string, string][] = [
  [UserController, 'create', 'signup'],
  [UserController, 'loginEmail', 'login'],
  [UserController, 'loginUsername', 'login'],
  [RecoveryController, 'recover', 'recover'],
  [PasswordResetController, 'request', 'resetRequest'],
  [PasswordResetController, 'confirm', 'resetConfirm'],
  [AuthController, 'refreshToken', 'refresh'],
  [AuthController, 'logout', 'logout'],
  [AccountController, 'changePassword', 'accountPassword'],
  [AccountController, 'deleteAccount', 'accountPassword'],
  [AccountController, 'createRecoveryCodes', 'accountPassword'],
  [OAuthPublicController, 'register', 'oauthRegister'],
  [OAuthPublicController, 'token', 'oauthToken'],
  [OAuthPublicController, 'revoke', 'oauthToken'],
  [OAuthApiController, 'decide', 'oauthAuthorize'],
  [TokensController, 'create', 'tokenCreate'],
  [McpController, 'handle', 'mcp'],
];

const ROWS = ROUTES.map(([c, m, g]) => [c.name, m, g, c] as const);

describe('OPS-03: auth routes are rate limited', () => {
  it.each(ROWS)('%s.%s is in group %s', (_name, method, group, ctor) => {
    const handler = (ctor.prototype as Record<string, object>)[method];
    expect(typeof handler).toBe('function');
    expect(Reflect.getMetadata(RATE_LIMIT_GROUP, handler)).toBe(group);
    const guards = (Reflect.getMetadata(GUARDS_METADATA, handler) ??
      []) as unknown[];
    expect(guards).toContain(AuthThrottlerGuard);
  });
});

describe('OPS-03: bcrypt 6 logs in users with bcrypt 5.1.1 hashes', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();
  const setHash = (username: string, hash: string) =>
    queryDb(
      BASE_URL,
      API_TEST_DB,
      'UPDATE users SET password = $1 WHERE username = $2',
      [hash, username],
    );

  beforeAll(async () => {
    delete process.env.INTERNAL_API_SECRET;
    app = await createTestApp();
    for (const name of ['legacy_2b', 'legacy_2a']) {
      const r = await request(server())
        .post('/api/user/create')
        .send({
          fullname: name,
          username: name,
          email: `${name}@example.com`,
          password: 'passw0rd1',
        });
      expect(r.status).toBe(201);
    }
    await setHash('legacy_2b', HASH_2B_COST_12);
    await setHash('legacy_2a', HASH_2A_COST_10);
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });

  it.each([
    ['legacy_2b', PW_2B],
    ['legacy_2a', PW_2A],
  ])('%s: right password signs in by email and by username', async (u, pw) => {
    const byEmail = await request(server())
      .post('/api/user/loginEmail')
      .send({ email: `${u}@example.com`, password: pw });
    expect(byEmail.status).toBe(201);
    expect(typeof byEmail.body.data.access_token).toBe('string');

    const byName = await request(server())
      .post('/api/user/loginUsername')
      .send({ username: u, password: pw });
    expect(byName.status).toBe(201);
    expect(typeof byName.body.data.access_token).toBe('string');
  });

  it.each(['legacy_2b', 'legacy_2a'])(
    '%s: wrong password is 401 and the stored hash is untouched',
    async (u) => {
      const r = await request(server())
        .post('/api/user/loginUsername')
        .send({ username: u, password: 'definitely-wrong' });
      expect(r.status).toBe(401);
      expect(r.body.message).toBe('Invalid credentials');
      const [row] = await queryDb<{ password: string }>(
        BASE_URL,
        API_TEST_DB,
        'SELECT password FROM users WHERE username = $1',
        [u],
      );
      expect(row.password).toBe(
        u === 'legacy_2b' ? HASH_2B_COST_12 : HASH_2A_COST_10,
      );
    },
  );
});
