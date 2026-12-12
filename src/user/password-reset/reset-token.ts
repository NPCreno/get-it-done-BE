import { randomBytes } from 'crypto';
import { hashSecret, newPrefix, secretMatches } from 'src/tokens/pat-format';

/**
 * Password reset token format (FEAT-01a): `gid_prt_<prefix>_<secret>`, built
 * like a personal access token (src/tokens/pat-format.ts): a 10-character
 * base62 prefix stored in clear as the lookup key, and 32 random bytes as
 * base64url stored only as sha256 hex. The marker lets secret scanners spot a
 * leaked token. Never log a token or a hash; the prefix is fine.
 */
export const RESET_MARKER = 'gid_prt_';
const RESET_RE = /^gid_prt_([0-9A-Za-z]{10})_([A-Za-z0-9_-]{43})$/;

/** How long a reset link works. */
export const RESET_TTL_MINUTES = 30;
/** Reset emails per account per hour; further requests are answered the same and send nothing. */
export const RESET_EMAILS_PER_HOUR = 3;

export interface NewResetToken {
  /** The full token: goes into the email once, never stored. */
  token: string;
  prefix: string;
  secretHash: string;
}

export function generateResetToken(): NewResetToken {
  const prefix = newPrefix();
  const secret = randomBytes(32).toString('base64url');
  return {
    token: `${RESET_MARKER}${prefix}_${secret}`,
    prefix,
    secretHash: hashSecret(secret),
  };
}

/** Null for anything that is not a well-formed reset token. */
export function parseResetToken(
  token: unknown,
): { prefix: string; secret: string } | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const m = RESET_RE.exec(token);
  return m ? { prefix: m[1], secret: m[2] } : null;
}

export { secretMatches };

/**
 * The link in the email. The token goes in the fragment (`#token=`), which
 * browsers never send to a server or put in a Referer header, so it stays out
 * of Vercel and Render logs. The page reads it and clears it from the address bar.
 */
export function resetLink(frontendUrl: string, token: string): string {
  return `${frontendUrl.replace(/\/+$/, '')}/reset-password#token=${encodeURIComponent(token)}`;
}
