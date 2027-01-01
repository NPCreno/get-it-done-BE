import { ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { buildThrottlers, generateKey, THROTTLER_DEFS } from './rate-limits';
import { RATE_LIMIT_GROUP } from './rate-limit.decorator';

function ctx(group: string | undefined, req: Partial<Request>) {
  const handler = () => undefined;
  if (group) Reflect.defineMetadata(RATE_LIMIT_GROUP, group, handler);
  return {
    getHandler: () => handler,
    getClass: () => class X {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}
const attested = () =>
  ({
    headers: { 'x-internal-secret': 's', 'x-client-ip': '1.2.3.4' },
    body: { username: 'u' },
    socket: {},
  }) as unknown as Request;

describe('throttler config (U4)', () => {
  beforeAll(() => {
    process.env.INTERNAL_API_SECRET = 's';
  });
  afterAll(() => {
    delete process.env.INTERNAL_API_SECRET;
  });

  it('every name is unique and belongs to known groups', () => {
    const names = THROTTLER_DEFS.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    for (const d of THROTTLER_DEFS) {
      if (d.name === 'bff-noip-1m') {
        expect([...d.groups].sort()).toEqual(
          [
            'login',
            'logout',
            'refresh',
            'signup',
            'recover',
            'resetRequest',
            'resetConfirm',
            'verifyConfirm',
            'socialStart',
            'socialCallback',
          ].sort(),
        );
      } else {
        expect(d.groups).toHaveLength(1);
      }
    }
  });

  it('skipIf is true for another group and for a handler with no group', () => {
    const throttlers = buildThrottlers({});
    const loginClient = throttlers.find((t) => t.name === 'login-client-1m')!;
    const skip = loginClient.skipIf!;
    expect(skip(ctx('login', attested()))).toBe(false);
    expect(skip(ctx('refresh', attested()))).toBe(true);
    expect(skip(ctx(undefined, attested()))).toBe(true);
  });

  it('only one set of throttlers runs per group', () => {
    const running = (group: string) =>
      buildThrottlers({})
        .filter((t) => !t.skipIf!(ctx(group, attested())))
        .map((t) => t.name);
    expect(running('login')).toEqual(['login-client-1m', 'login-client-1h']);
    expect(running('refresh')).toEqual(['refresh-client-1m']);
    expect(running('logout')).toEqual(['logout-client-1m']);
    expect(running('signup')).toEqual(['signup-client-1h', 'signup-client-1d']);
    expect(running('chatMessage')).toEqual(['chat-message-user-1m']);
    expect(running('taskComment')).toEqual(['task-comment-user-1m']);
    expect(running('taskFile')).toEqual(['task-file-user-1m']);
    expect(running('chatMember')).toEqual(['chat-member-user-1h']);
    expect(running('tokenCreate')).toEqual(['token-create-user-1h']);
    expect(running('mcp')).toEqual(['mcp-token-1m']);
    expect(running('oauthRegister')).toEqual([
      'oauth-register-client-1h',
      'oauth-register-global-1h',
    ]);
    expect(running('oauthToken')).toEqual([
      'oauth-token-client-1m',
      'oauth-token-global-1m',
    ]);
    expect(running('oauthAuthorize')).toEqual(['oauth-authorize-user-1m']);
    expect(running('recover')).toEqual(['recover-client-15m']);
    expect(running('resetRequest')).toEqual(['reset-request-client-15m']);
    expect(running('resetConfirm')).toEqual(['reset-confirm-client-15m']);
    expect(running('socialStart')).toEqual(['social-start-client-15m']);
    expect(running('socialCallback')).toEqual(['social-callback-client-15m']);
    expect(running('socialLink')).toEqual(['social-link-user-15m']);
  });

  it('login throttlers are backstops: new limits, no identifier or per-socket limit (BUG-08)', () => {
    const names = THROTTLER_DEFS.map((d) => d.name);
    expect(names).not.toContain('login-identifier-15m');
    expect(names).not.toContain('login-xri-1m');
    const login = THROTTLER_DEFS.filter((d) => d.groups.includes('login'));
    expect(
      login.map((d) => [d.name, d.runsFor, d.tracker, d.limit, d.ttl]),
    ).toEqual([
      ['login-client-1m', 'attested', 'client', 30, 60_000],
      ['login-client-1h', 'attested', 'client', 100, 3_600_000],
      ['login-unattested-1m', 'unattested', 'unattested', 60, 60_000],
      ['bff-noip-1m', 'noip', 'bff-noip', 300, 60_000],
    ]);
    // an unattested login runs only the one site-wide bucket
    const unattested = {
      headers: { 'x-real-ip': '9.9.9.9' },
      body: { username: 'u' },
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as Request;
    expect(
      buildThrottlers({})
        .filter((t) => !t.skipIf!(ctx('login', unattested)))
        .map((t) => t.name),
    ).toEqual(['login-unattested-1m']);
  });

  it('the OAuth token throttler keys on a well-formed posted client_id only (FEAT-07c)', () => {
    const t = buildThrottlers({}).find(
      (i) => i.name === 'oauth-token-client-1m',
    )!;
    expect(t.limit).toBe(60);
    const tracker = t.getTracker as (r: Record<string, any>) => string;
    const id = 'gid_cli_AAAAAAAAAAAAAAAAAAAAAA';
    expect(tracker({ body: { client_id: id } })).toBe(`oauth:${id}`);
    expect(tracker({ body: { client_id: 'x'.repeat(500) } })).toBe(
      'oauth:invalid',
    );
    expect(tracker({ body: { client_id: [id] } })).toBe('oauth:invalid');
    expect(tracker({})).toBe('oauth:invalid');
  });

  it('chat throttlers key on the token user, never the IP', () => {
    const t = buildThrottlers({});
    const msg = t.find((i) => i.name === 'chat-message-user-1m')!;
    expect(msg.limit).toBe(30);
    expect(msg.ttl).toBe(60_000);
    const tracker = msg.getTracker as (r: Record<string, any>) => string;
    expect(tracker({ ...attested(), user: { sub: 'u1' } })).toBe('user:u1');
    expect(tracker({ ...attested(), user: { sub: 'u2' } })).toBe('user:u2');
    expect(tracker(attested())).toBe('user:unknown');
  });

  it('the mcp throttler keys on the personal access token id', () => {
    const t = buildThrottlers({}).find((i) => i.name === 'mcp-token-1m')!;
    expect([t.limit, t.ttl]).toEqual([120, 60_000]);
    const tracker = t.getTracker as (r: Record<string, any>) => string;
    expect(tracker({ ...attested(), auth: { clientId: 't1' } })).toBe('pat:t1');
    expect(tracker(attested())).toBe('pat:unknown');
    const create = buildThrottlers({}).find(
      (i) => i.name === 'token-create-user-1h',
    )!;
    expect([create.limit, create.ttl]).toEqual([10, 3_600_000]);
  });

  it('password reset limits: 5 and 10 per 15 minutes, per client (FEAT-02a)', () => {
    const defs = THROTTLER_DEFS.filter(
      (d) =>
        d.groups.includes('resetRequest') || d.groups.includes('resetConfirm'),
    ).filter((d) => d.name !== 'bff-noip-1m');
    expect(
      defs.map((d) => [d.name, d.runsFor, d.tracker, d.limit, d.ttl]),
    ).toEqual([
      ['reset-request-client-15m', 'attested', 'client', 5, 900_000],
      ['reset-request-unattested-15m', 'unattested', 'unattested', 5, 900_000],
      ['reset-confirm-client-15m', 'attested', 'client', 10, 900_000],
      ['reset-confirm-unattested-15m', 'unattested', 'unattested', 10, 900_000],
    ]);
  });

  it('generateKey ignores the handler and separates names', () => {
    const a = ctx('login', attested());
    const b = ctx('login', attested());
    expect(generateKey(a, 'ip:1', 'n')).toBe(generateKey(b, 'ip:1', 'n'));
    expect(generateKey(a, 'ip:1', 'n')).not.toBe(generateKey(a, 'ip:1', 'm'));
  });

  it('applies overrides and always blocks for the window', () => {
    const t = buildThrottlers({ 'login-client-1m': { limit: 2, ttl: 1000 } });
    const x = t.find((i) => i.name === 'login-client-1m')!;
    expect([x.limit, x.ttl, x.blockDuration]).toEqual([2, 1000, 1000]);
  });
});
