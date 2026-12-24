import { createHash, createHmac, randomBytes } from 'crypto';
import { API_CONTRACT } from 'src/common/api-contract';

/**
 * FEAT-04a: the outside sign-in providers (Google, Discord; FEAT-04c
 * Facebook). Pure helpers plus the two HTTP calls each provider needs (code
 * exchange, profile).
 * Never log a code, token, verifier, secret or email.
 */
export type SocialProvider = (typeof API_CONTRACT.social.providers)[number];

export const SOCIAL_PROVIDERS: readonly SocialProvider[] =
  API_CONTRACT.social.providers;

export function isSocialProvider(v: unknown): v is SocialProvider {
  return (
    typeof v === 'string' && (SOCIAL_PROVIDERS as readonly string[]).includes(v)
  );
}

export interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

/** Env var names per provider. Both set = the provider is on. */
export const PROVIDER_ENV: Record<
  SocialProvider,
  { id: string; secret: string }
> = {
  google: { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET' },
  discord: { id: 'DISCORD_CLIENT_ID', secret: 'DISCORD_CLIENT_SECRET' },
  facebook: { id: 'FACEBOOK_CLIENT_ID', secret: 'FACEBOOK_CLIENT_SECRET' },
};

export function credentialsFor(
  provider: SocialProvider,
  env: NodeJS.ProcessEnv = process.env,
): ProviderCredentials | null {
  const names = PROVIDER_ENV[provider];
  const clientId = env[names.id]?.trim() ?? '';
  const clientSecret = env[names.secret]?.trim() ?? '';
  return clientId !== '' && clientSecret !== ''
    ? { clientId, clientSecret }
    : null;
}

/** The providers with a client id and secret, in contract order. */
export function enabledProviders(
  env: NodeJS.ProcessEnv = process.env,
): SocialProvider[] {
  return SOCIAL_PROVIDERS.filter((p) => credentialsFor(p, env) !== null);
}

/** FRONTEND_URL + callbackPath + '/<provider>' (registered with the provider). */
export function redirectUriFor(
  provider: SocialProvider,
  env: NodeJS.ProcessEnv = process.env,
): string {
  let origin = 'http://localhost:3000';
  try {
    if (env.FRONTEND_URL) origin = new URL(env.FRONTEND_URL).origin;
  } catch {
    // validateEnv rejects a bad FRONTEND_URL in production; keep the default.
  }
  return `${origin}${API_CONTRACT.social.callbackPath}/${provider}`;
}

/** 32 random bytes, base64url (43 characters). */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** RFC 7636 S256. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** FEAT-04c: the Graph API version every Facebook call is pinned to. */
export const FACEBOOK_GRAPH_VERSION = 'v27.0';

const ENDPOINTS: Record<
  SocialProvider,
  { authorize: string; token: string; profile: string; scope: string }
> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    profile: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    profile: 'https://discord.com/api/users/@me',
    scope: 'identify email',
  },
  // FEAT-04c: Facebook Login, manual flow. email + public_profile only, so
  // no App Review. The token exchange is a GET (Meta's documented form).
  facebook: {
    authorize: `https://www.facebook.com/${FACEBOOK_GRAPH_VERSION}/dialog/oauth`,
    token: `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/oauth/access_token`,
    profile: `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/me`,
    scope: 'email,public_profile',
  },
};

/** The provider's consent page the browser is sent to. */
export function authorizeUrl(
  provider: SocialProvider,
  creds: ProviderCredentials,
  opts: { state: string; verifier: string; redirectUri: string },
): string {
  const e = ENDPOINTS[provider];
  const q = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: e.scope,
    state: opts.state,
  });
  if (provider === 'google') {
    q.set('code_challenge', pkceChallenge(opts.verifier));
    q.set('code_challenge_method', 'S256');
    q.set('prompt', 'select_account');
  }
  return `${e.authorize}?${q.toString()}`;
}

/** What we keep from a provider profile. */
export interface SocialProfile {
  /** The provider's stable user id. */
  subject: string;
  /** Lower-cased; null when the provider gave none. */
  email: string | null;
  /** True only when the provider says it confirmed the email. */
  emailVerified: boolean;
  /** Display name, may be empty. */
  name: string;
  /** A username hint (Discord username, else the email's local part). */
  handle: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

function cleanEmail(v: unknown): string | null {
  const e = str(v).trim().toLowerCase();
  return e.includes('@') && e.length <= 320 ? e : null;
}

/** Google userinfo (OIDC): sub, email, email_verified, name. */
export function normalizeGoogle(raw: unknown): SocialProfile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const subject = str(r.sub);
  if (!subject || subject.length > 255) return null;
  const email = cleanEmail(r.email);
  return {
    subject,
    email,
    emailVerified:
      email !== null &&
      (r.email_verified === true || r.email_verified === 'true'),
    name: str(r.name).replace(CONTROL, '').trim(),
    handle: email ? email.split('@')[0] : '',
  };
}

/** Discord /users/@me: id, username, global_name, email, verified. */
export function normalizeDiscord(raw: unknown): SocialProfile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const subject = str(r.id);
  if (!/^\d{1,30}$/.test(subject)) return null;
  const email = cleanEmail(r.email);
  const username = str(r.username);
  return {
    subject,
    email,
    emailVerified: email !== null && r.verified === true,
    name: (str(r.global_name) || username).replace(CONTROL, '').trim(),
    handle: username || (email ? email.split('@')[0] : ''),
  };
}

/**
 * FEAT-04c: Facebook /me?fields=id,name,email. Facebook sends no "email
 * confirmed" flag, so emailVerified is always false: a Facebook email never
 * connects to an existing account, and an account it makes starts
 * unconfirmed. `email` is missing when the person has none (or declined it).
 */
export function normalizeFacebook(raw: unknown): SocialProfile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const subject = str(r.id);
  if (!/^\d{1,30}$/.test(subject)) return null;
  const email = cleanEmail(r.email);
  const name = str(r.name).replace(CONTROL, '').trim();
  return {
    subject,
    email,
    emailVerified: false,
    name,
    handle: name || (email ? email.split('@')[0] : ''),
  };
}

/** Graph API appsecret_proof: HMAC-SHA256 of the access token, app secret key. */
export function appSecretProof(accessToken: string, appSecret: string): string {
  return createHmac('sha256', appSecret).update(accessToken).digest('hex');
}

/** The token request: Google and Discord a form POST, Facebook a GET. */
export function tokenRequest(
  provider: SocialProvider,
  creds: ProviderCredentials,
  opts: { code: string; verifier: string; redirectUri: string },
): { url: string; init: RequestInit } {
  const e = ENDPOINTS[provider];
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: opts.code,
    redirect_uri: opts.redirectUri,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });
  if (provider === 'google') form.set('code_verifier', opts.verifier);
  if (provider === 'facebook') {
    form.delete('grant_type');
    return {
      url: `${e.token}?${form.toString()}`,
      init: { method: 'GET', headers: { Accept: 'application/json' } },
    };
  }
  return {
    url: e.token,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    },
  };
}

/** The profile URL; Facebook names its fields and adds appsecret_proof. */
export function profileUrl(
  provider: SocialProvider,
  creds: ProviderCredentials,
  accessToken: string,
): string {
  const e = ENDPOINTS[provider];
  if (provider !== 'facebook') return e.profile;
  const q = new URLSearchParams({
    fields: 'id,name,email',
    appsecret_proof: appSecretProof(accessToken, creds.clientSecret),
  });
  return `${e.profile}?${q.toString()}`;
}

const NORMALIZE: Record<
  SocialProvider,
  (raw: unknown) => SocialProfile | null
> = {
  google: normalizeGoogle,
  discord: normalizeDiscord,
  facebook: normalizeFacebook,
};

const { limits, patterns } = API_CONTRACT;
const USERNAME_RE = new RegExp(patterns.username);

/**
 * A username base from a hint: only [A-Za-z0-9_], at most usernameMax - 5
 * (room for "_" + 4 digits), at least usernameMin (padded with "user").
 */
export function usernameBase(hint: string): string {
  let base = hint
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_]/g, '')
    .slice(0, limits.usernameMax - 5);
  if (base.length < limits.usernameMin) base = `user${base}`;
  return base;
}

/** The candidates tried in order: the base, then base_NNNN. */
export function usernameCandidates(
  hint: string,
  tries: number,
  rand: () => number = Math.random,
): string[] {
  const base = usernameBase(hint);
  const out = [base];
  for (let i = 1; i < tries; i++) {
    out.push(`${base}_${String(Math.floor(rand() * 10_000)).padStart(4, '0')}`);
  }
  return out.filter((u) => USERNAME_RE.test(u));
}

/** The account's full name: the provider name if it fits, else the username. */
export function fullnameFor(name: string, username: string): string {
  const n = name.slice(0, limits.fullnameMax).trim();
  return n.length >= limits.fullnameMin ? n : username;
}

/** Thrown when the provider is unreachable or refuses the code. */
export class ProviderError extends Error {}

const HTTP_TIMEOUT_MS = 10_000;

/**
 * Exchanges the code and reads the profile. Any failure (network, non-2xx,
 * malformed body) is a ProviderError; nothing about it is logged here.
 */
export async function fetchProfile(
  provider: SocialProvider,
  creds: ProviderCredentials,
  opts: { code: string; verifier: string; redirectUri: string },
): Promise<SocialProfile> {
  const token = tokenRequest(provider, creds, opts);
  let accessToken: string;
  try {
    const res = await fetch(token.url, {
      ...token.init,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!res.ok) throw new ProviderError(`token ${res.status}`);
    const body = (await res.json()) as { access_token?: unknown };
    if (typeof body.access_token !== 'string' || body.access_token === '')
      throw new ProviderError('token body');
    accessToken = body.access_token;
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError('token network');
  }
  let raw: unknown;
  try {
    const res = await fetch(profileUrl(provider, creds, accessToken), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!res.ok) throw new ProviderError(`profile ${res.status}`);
    raw = await res.json();
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError('profile network');
  }
  const profile = NORMALIZE[provider](raw);
  if (!profile) throw new ProviderError('profile body');
  return profile;
}
