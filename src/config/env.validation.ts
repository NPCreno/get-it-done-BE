import { JwtService } from '@nestjs/jwt';
import { parseAllowedOrigins } from '../mcp/mcp-origin';

/**
 * Boot-time environment validation. Pure: returns problems, never prints and
 * never includes a value in a message (names and rules only).
 *
 * `AppEnv` is a diagnostic view of what will run. It is NOT written back to
 * process.env and is not handed to TypeORM, CORS or the JWT code, which keep
 * their own reads and defaults; the defaults here mirror those readers.
 */
export interface AppEnv {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  DATABASE_URL: string;
  DATABASE_SYNCHRONIZE: boolean;
  FRONTEND_URL: string;
  JWT_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_EXPIRATION: string;
  JWT_REFRESH_EXPIRATION: string;
  JWT_REFRESH_EXPIRATION_SHORT: string;
  REFRESH_REUSE_GRACE_SECONDS: number;
  INTERNAL_API_SECRET?: string;
  /** FEAT-07a: browser origins allowed on /mcp (empty: none). */
  MCP_ALLOWED_ORIGINS: string[];
  /** FEAT-02a: password reset by email is on (BREVO_API_KEY and MAIL_FROM_EMAIL set). */
  MAIL_ENABLED: boolean;
  /** FEAT-02a: BREVO_SANDBOX=true, Brevo checks requests and sends nothing. */
  BREVO_SANDBOX: boolean;
}

export interface EnvResult {
  env: AppEnv;
  errors: string[];
  warnings: string[];
}

const NODE_ENVS = ['development', 'test', 'production'] as const;
const MIN_SECRET_LENGTH = 32;
const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAIL_FROM_NAME_MAX = 70;

/** Shared by validateEnv and the migration CLI. Returns the rule that failed, never the value. */
export function checkDatabaseUrl(value: string | undefined): string | null {
  if (!value) return 'required';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'must be a postgres:// or postgresql:// URL';
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
    return 'must be a postgres:// or postgresql:// URL';
  if (!url.hostname) return 'must include a host';
  return null;
}

/** For the migration CLI: only DATABASE_URL matters there. */
export function validateDatabaseEnv(raw: NodeJS.ProcessEnv): {
  errors: string[];
} {
  const problem = checkDatabaseUrl(raw.DATABASE_URL);
  return { errors: problem ? [`DATABASE_URL: ${problem}`] : [] };
}

export function formatEnvErrors(errors: string[]): string {
  return `Invalid environment configuration:\n${errors.map((e) => `  - ${e}`).join('\n')}`;
}

const isDigits = (v: string) => /^\d+$/.test(v);
const isLocalHost = (host: string) =>
  host === 'localhost' ||
  host.endsWith('.localhost') ||
  host === '0.0.0.0' ||
  host === '[::1]' ||
  /^127\.\d+\.\d+\.\d+$/.test(host);

/**
 * Checks a jsonwebtoken `expiresIn` string with the real signer. A unit-less
 * numeric string is milliseconds to jsonwebtoken ("3600" = 3.6 s), so it is
 * rejected; zero or negative lifetimes are rejected too.
 */
function checkExpiry(value: string): string | null {
  if (/^\s*-?\d+(\.\d+)?\s*$/.test(value))
    return 'must include a unit, e.g. 3600s, 15m, 1h ("3600" means 3600 milliseconds)';
  const jwt = new JwtService();
  try {
    const token = jwt.sign(
      {},
      { secret: 'probe', expiresIn: value as unknown as number },
    );
    const p = jwt.decode<{ exp?: number; iat?: number }>(token);
    if (!p || typeof p.exp !== 'number' || typeof p.iat !== 'number')
      return 'is not a valid duration, e.g. 15m, 1h, 3600s, 7d';
    if (p.exp - p.iat <= 0) return 'must be a positive duration of at least 1s';
    return null;
  } catch {
    return 'is not a valid duration, e.g. 15m, 1h, 3600s, 7d';
  }
}

function checkFrontendUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'must be an absolute http(s) URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return 'must be an absolute http(s) URL';
  if (!url.hostname) return 'must include a host';
  if (value !== url.origin)
    return 'must be an origin only (scheme://host[:port]: no path, query, hash, credentials or trailing slash)';
  return null;
}

export function validateEnv(raw: NodeJS.ProcessEnv): EnvResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (name: string, rule: string) => errors.push(`${name}: ${rule}`);

  // NODE_ENV
  let nodeEnv: AppEnv['NODE_ENV'] = 'development';
  const rawNodeEnv = raw.NODE_ENV;
  // A hosted deploy must say NODE_ENV, or it silently runs as development and
  // skips the production checks. Render sets RENDER=true on every service.
  const host = raw.RENDER
    ? 'Render'
    : raw.RAILWAY_ENVIRONMENT_NAME || raw.RAILWAY_PROJECT_ID
      ? 'Railway'
      : null;
  if (rawNodeEnv === undefined || rawNodeEnv === '') {
    if (host)
      err(
        'NODE_ENV',
        `must be set explicitly on ${host} (expected "production")`,
      );
  } else if ((NODE_ENVS as readonly string[]).includes(rawNodeEnv)) {
    nodeEnv = rawNodeEnv as AppEnv['NODE_ENV'];
  } else {
    err('NODE_ENV', 'must be one of development, test, production');
  }
  const isProd = nodeEnv === 'production';

  // PORT
  let port = 8000;
  if (raw.PORT !== undefined) {
    const n = isDigits(raw.PORT) ? Number(raw.PORT) : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= 65535) port = n;
    else err('PORT', 'must be a whole number from 1 to 65535');
  }

  // Database
  const dbProblem = checkDatabaseUrl(raw.DATABASE_URL);
  if (dbProblem) err('DATABASE_URL', dbProblem);

  let sync = false;
  if (raw.DATABASE_SYNCHRONIZE !== undefined) {
    if (raw.DATABASE_SYNCHRONIZE === 'true') sync = true;
    else if (raw.DATABASE_SYNCHRONIZE !== 'false')
      err('DATABASE_SYNCHRONIZE', 'must be exactly "true" or "false"');
  }
  if (sync && isProd)
    err('DATABASE_SYNCHRONIZE', 'must not be "true" when NODE_ENV=production');

  // FRONTEND_URL
  let frontend = 'http://localhost:3000';
  if (raw.FRONTEND_URL === undefined || raw.FRONTEND_URL === '') {
    if (isProd) err('FRONTEND_URL', 'required when NODE_ENV=production');
  } else {
    const problem = checkFrontendUrl(raw.FRONTEND_URL);
    if (problem) {
      err('FRONTEND_URL', problem);
    } else {
      frontend = raw.FRONTEND_URL;
      if (isProd && isLocalHost(new URL(frontend).hostname)) {
        if (raw.FRONTEND_URL_ALLOW_LOCAL === 'true')
          warnings.push(
            'FRONTEND_URL_ALLOW_LOCAL=true: a local FRONTEND_URL is accepted in production mode',
          );
        else
          err(
            'FRONTEND_URL',
            'must not be a local address when NODE_ENV=production (set FRONTEND_URL_ALLOW_LOCAL=true only for a local smoke test)',
          );
      }
    }
  }

  // Secrets
  if (!raw.JWT_SECRET) err('JWT_SECRET', 'required');
  if (!raw.JWT_REFRESH_SECRET) err('JWT_REFRESH_SECRET', 'required');
  // OPS-05: in production a short or shared JWT secret refuses to boot (a
  // guessable HS256 key lets anyone mint a session). Other modes keep short
  // dev and test secrets working.
  if (isProd) {
    for (const k of ['JWT_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      const v = raw[k];
      if (v && v.length < MIN_SECRET_LENGTH)
        err(
          k,
          `must be at least ${MIN_SECRET_LENGTH} characters when NODE_ENV=production (generate with: openssl rand -base64 48)`,
        );
    }
    if (raw.JWT_SECRET && raw.JWT_SECRET === raw.JWT_REFRESH_SECRET)
      err(
        'JWT_REFRESH_SECRET',
        'must differ from JWT_SECRET when NODE_ENV=production',
      );
  }
  if (!raw.INTERNAL_API_SECRET)
    warnings.push(
      'INTERNAL_API_SECRET is not set: client IPs will not be recorded.',
    );
  else if (isProd && raw.INTERNAL_API_SECRET.length < MIN_SECRET_LENGTH)
    // A warning, not an error: the FE holds the same value, so both sides
    // must change together before this can be enforced.
    warnings.push(
      `INTERNAL_API_SECRET: shorter than ${MIN_SECRET_LENGTH} characters; rotate it (Render and Vercel together) to a longer random value`,
    );

  // Expiries
  let access = '';
  if (!raw.JWT_ACCESS_EXPIRATION) err('JWT_ACCESS_EXPIRATION', 'required');
  else {
    access = raw.JWT_ACCESS_EXPIRATION;
    const p = checkExpiry(access);
    if (p) err('JWT_ACCESS_EXPIRATION', p);
  }
  const optionalExpiry = (name: string, fallback: string): string => {
    const v = raw[name];
    if (v === undefined) return fallback;
    const p = checkExpiry(v);
    if (p) err(name, p);
    return v;
  };
  const refresh = optionalExpiry('JWT_REFRESH_EXPIRATION', '7d');
  const refreshShort = optionalExpiry('JWT_REFRESH_EXPIRATION_SHORT', '1d');

  // Refresh reuse grace
  let grace = 30;
  if (raw.REFRESH_REUSE_GRACE_SECONDS !== undefined) {
    const n = isDigits(raw.REFRESH_REUSE_GRACE_SECONDS)
      ? Number(raw.REFRESH_REUSE_GRACE_SECONDS)
      : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 3600) grace = n;
    else
      err(
        'REFRESH_REUSE_GRACE_SECONDS',
        'must be a whole number from 0 to 3600',
      );
  }

  // FEAT-07c: the OAuth issuer is RENDER_EXTERNAL_URL (set by Render), else
  // PUBLIC_API_URL, else http://localhost:<PORT>.
  if (raw.PUBLIC_API_URL !== undefined && raw.PUBLIC_API_URL !== '') {
    const problem = checkFrontendUrl(raw.PUBLIC_API_URL);
    if (problem) err('PUBLIC_API_URL', problem);
  }
  if (isProd && !raw.RENDER_EXTERNAL_URL && !raw.PUBLIC_API_URL)
    warnings.push(
      'neither RENDER_EXTERNAL_URL nor PUBLIC_API_URL is set: OAuth metadata names http://localhost, so MCP connectors cannot sign in',
    );

  // MCP_ALLOWED_ORIGINS (optional, comma-separated origins)
  const mcpOrigins = parseAllowedOrigins(raw.MCP_ALLOWED_ORIGINS);
  if (mcpOrigins.error) err('MCP_ALLOWED_ORIGINS', mcpOrigins.error);

  // FEAT-02a: email through Brevo, all optional. Never a value in a message.
  const brevoKey = raw.BREVO_API_KEY?.trim() ?? '';
  const mailFrom = raw.MAIL_FROM_EMAIL?.trim() ?? '';
  if (mailFrom !== '' && !SIMPLE_EMAIL.test(mailFrom))
    err('MAIL_FROM_EMAIL', 'must be an email address');
  if (brevoKey !== '' && mailFrom === '')
    warnings.push(
      'BREVO_API_KEY is set but MAIL_FROM_EMAIL is not: password reset by email is off',
    );
  if (brevoKey === '' && mailFrom !== '')
    warnings.push(
      'MAIL_FROM_EMAIL is set but BREVO_API_KEY is not: password reset by email is off',
    );
  if (
    raw.MAIL_FROM_NAME !== undefined &&
    raw.MAIL_FROM_NAME.length > MAIL_FROM_NAME_MAX
  )
    err('MAIL_FROM_NAME', `must be at most ${MAIL_FROM_NAME_MAX} characters`);
  let brevoSandbox = false;
  if (raw.BREVO_SANDBOX !== undefined && raw.BREVO_SANDBOX !== '') {
    if (raw.BREVO_SANDBOX === 'true') brevoSandbox = true;
    else if (raw.BREVO_SANDBOX !== 'false')
      err('BREVO_SANDBOX', 'must be exactly "true" or "false"');
  }

  // FEAT-04a/04c: sign in with Google / Discord / Facebook, optional. Both
  // halves or neither.
  for (const [label, id, secret] of [
    ['Google', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    ['Discord', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET'],
    ['Facebook', 'FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET'],
  ] as const) {
    const hasId = (raw[id]?.trim() ?? '') !== '';
    const hasSecret = (raw[secret]?.trim() ?? '') !== '';
    if (hasId !== hasSecret)
      warnings.push(
        `${hasId ? id : secret} is set but ${hasId ? secret : id} is not: ${label} sign-in is off`,
      );
  }

  return {
    env: {
      NODE_ENV: nodeEnv,
      PORT: port,
      DATABASE_URL: raw.DATABASE_URL ?? '',
      DATABASE_SYNCHRONIZE: sync,
      FRONTEND_URL: frontend,
      JWT_SECRET: raw.JWT_SECRET ?? '',
      JWT_REFRESH_SECRET: raw.JWT_REFRESH_SECRET ?? '',
      JWT_ACCESS_EXPIRATION: access,
      JWT_REFRESH_EXPIRATION: refresh,
      JWT_REFRESH_EXPIRATION_SHORT: refreshShort,
      REFRESH_REUSE_GRACE_SECONDS: grace,
      INTERNAL_API_SECRET: raw.INTERNAL_API_SECRET || undefined,
      MCP_ALLOWED_ORIGINS: mcpOrigins.origins,
      MAIL_ENABLED:
        brevoKey !== '' && mailFrom !== '' && SIMPLE_EMAIL.test(mailFrom),
      BREVO_SANDBOX: brevoSandbox,
    },
    errors,
    warnings,
  };
}
