import {
  enabledProviders,
  fullnameFor,
  normalizeDiscord,
  normalizeGoogle,
  pkceChallenge,
  redirectUriFor,
  usernameBase,
  usernameCandidates,
} from './social-providers';
import { SocialStateService } from './social-state.service';

describe('social providers (FEAT-04a)', () => {
  it('a provider is on only with both its client id and secret', () => {
    expect(enabledProviders({})).toEqual([]);
    expect(
      enabledProviders({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: ' ' }),
    ).toEqual([]);
    expect(
      enabledProviders({
        GOOGLE_CLIENT_ID: 'a',
        GOOGLE_CLIENT_SECRET: 'b',
        DISCORD_CLIENT_ID: 'c',
        DISCORD_CLIENT_SECRET: 'd',
      }),
    ).toEqual(['google', 'discord']);
  });

  it('the callback is FRONTEND_URL origin + /auth/callback/<provider>', () => {
    expect(redirectUriFor('google', {})).toBe(
      'http://localhost:3000/auth/callback/google',
    );
    expect(
      redirectUriFor('discord', { FRONTEND_URL: 'https://x.example/path/' }),
    ).toBe('https://x.example/auth/callback/discord');
  });

  it('PKCE S256 matches RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('Google: email only counts as confirmed when Google says so', () => {
    expect(
      normalizeGoogle({
        sub: '1',
        email: ' A@B.com ',
        email_verified: true,
        name: 'Ada\u0007 L',
      }),
    ).toEqual({
      subject: '1',
      email: 'a@b.com',
      emailVerified: true,
      name: 'Ada L',
      handle: 'a',
    });
    expect(normalizeGoogle({ sub: '1', email: 'a@b.com' })?.emailVerified).toBe(
      false,
    );
    expect(normalizeGoogle({ email: 'a@b.com' })).toBeNull();
    expect(normalizeGoogle(null)).toBeNull();
  });

  it('Discord: numeric id, verified flag, global name then username', () => {
    expect(
      normalizeDiscord({
        id: '123',
        username: 'ren_x',
        global_name: 'Ren',
        email: 'r@x.io',
        verified: true,
      }),
    ).toEqual({
      subject: '123',
      email: 'r@x.io',
      emailVerified: true,
      name: 'Ren',
      handle: 'ren_x',
    });
    expect(normalizeDiscord({ id: 'abc' })).toBeNull();
    expect(
      normalizeDiscord({ id: '1', username: 'u', email: 'r@x.io' })
        ?.emailVerified,
    ).toBe(false);
  });

  it('usernames follow the signup pattern and length', () => {
    expect(usernameBase('ada.lovelace')).toBe('adalovelace');
    expect(usernameBase('é')).toBe('usere');
    expect(usernameBase('')).toBe('user');
    expect(usernameBase('a'.repeat(40))).toHaveLength(15);
    const c = usernameCandidates('ada', 3, () => 0.1234);
    expect(c).toEqual(['ada', 'ada_1234', 'ada_1234']);
    for (const u of usernameCandidates('x'.repeat(30), 6))
      expect(u).toMatch(/^[A-Za-z0-9_]{3,20}$/);
  });

  it('full name falls back to the username when too short', () => {
    expect(fullnameFor('Ada Lovelace', 'ada')).toBe('Ada Lovelace');
    expect(fullnameFor('Al', 'alpha')).toBe('alpha');
    expect(fullnameFor('x'.repeat(80), 'u')).toHaveLength(50);
  });
});

describe('SocialStateService (FEAT-04a)', () => {
  const entry = {
    provider: 'google' as const,
    mode: 'login' as const,
    userId: null,
    rememberMe: false,
  };

  it('a state works once, for its provider and mode only', () => {
    const s = new SocialStateService();
    const { state, verifier } = s.create(entry);
    expect(s.consume(state, 'google', 'login')?.verifier).toBe(verifier);
    expect(s.consume(state, 'google', 'login')).toBeNull();
    const other = s.create(entry).state;
    expect(s.consume(other, 'discord', 'login')).toBeNull();
    // Used up by the wrong lookup too.
    expect(s.consume(other, 'google', 'login')).toBeNull();
    const link = s.create(entry).state;
    expect(s.consume(link, 'google', 'link')).toBeNull();
  });

  it('expires after stateMinutes and prunes on write', () => {
    const s = new SocialStateService();
    let t = 1_000_000;
    s.now = () => t;
    const { state } = s.create(entry);
    t += 10 * 60_000;
    expect(s.consume(state, 'google', 'login')).toBeNull();
    s.create(entry);
    t += 10 * 60_000;
    s.create(entry);
    expect(s.size()).toBe(1);
  });
});
