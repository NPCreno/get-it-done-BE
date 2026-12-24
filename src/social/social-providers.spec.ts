import { createHmac } from 'crypto';
import {
  appSecretProof,
  authorizeUrl,
  enabledProviders,
  FACEBOOK_GRAPH_VERSION,
  normalizeFacebook,
  profileUrl,
  tokenRequest,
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
    expect(
      enabledProviders({
        FACEBOOK_CLIENT_ID: 'e',
        FACEBOOK_CLIENT_SECRET: 'f',
      }),
    ).toEqual(['facebook']);
  });

  it('Facebook (FEAT-04c): email never counts as confirmed; no email is null', () => {
    expect(
      normalizeFacebook({
        id: '987',
        name: 'Ada\u0007 Love',
        email: 'A@B.com',
      }),
    ).toEqual({
      subject: '987',
      email: 'a@b.com',
      emailVerified: false,
      name: 'Ada Love',
      handle: 'Ada Love',
    });
    expect(normalizeFacebook({ id: '987', name: 'Ada' })).toEqual({
      subject: '987',
      email: null,
      emailVerified: false,
      name: 'Ada',
      handle: 'Ada',
    });
    expect(normalizeFacebook({ id: 'abc', name: 'x' })).toBeNull();
    expect(normalizeFacebook(null)).toBeNull();
  });

  it('Facebook (FEAT-04c): consent URL, GET token exchange, profile with appsecret_proof', () => {
    const creds = { clientId: 'fb-app', clientSecret: 'fb-secret' };
    const url = new URL(
      authorizeUrl('facebook', creds, {
        state: 's1',
        verifier: 'v1',
        redirectUri: 'https://site.example/auth/callback/facebook',
      }),
    );
    expect(url.origin + url.pathname).toBe(
      `https://www.facebook.com/${FACEBOOK_GRAPH_VERSION}/dialog/oauth`,
    );
    expect(url.searchParams.get('scope')).toBe('email,public_profile');
    expect(url.searchParams.get('state')).toBe('s1');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.has('code_challenge')).toBe(false);

    const t = tokenRequest('facebook', creds, {
      code: 'c1',
      verifier: 'v1',
      redirectUri: 'https://site.example/auth/callback/facebook',
    });
    expect(t.init.method).toBe('GET');
    expect(t.init.body).toBeUndefined();
    const tu = new URL(t.url);
    expect(tu.origin + tu.pathname).toBe(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/oauth/access_token`,
    );
    expect(tu.searchParams.get('code')).toBe('c1');
    expect(tu.searchParams.get('client_id')).toBe('fb-app');
    expect(tu.searchParams.has('grant_type')).toBe(false);

    const proof = createHmac('sha256', 'fb-secret').update('tok').digest('hex');
    expect(appSecretProof('tok', 'fb-secret')).toBe(proof);
    const pu = new URL(profileUrl('facebook', creds, 'tok'));
    expect(pu.pathname).toBe(`/${FACEBOOK_GRAPH_VERSION}/me`);
    expect(pu.searchParams.get('fields')).toBe('id,name,email');
    expect(pu.searchParams.get('appsecret_proof')).toBe(proof);
    expect(pu.searchParams.has('access_token')).toBe(false);
    // Google and Discord keep their form POST.
    expect(
      tokenRequest('discord', creds, {
        code: 'c',
        verifier: 'v',
        redirectUri: 'r',
      }).init.method,
    ).toBe('POST');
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
