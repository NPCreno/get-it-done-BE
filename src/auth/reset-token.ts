import { createHash, randomBytes } from 'crypto';

/**
 * FEAT-02a: password-reset link tokens. 32 bytes from crypto.randomBytes
 * (256 bits) as base64url: 43 characters of [A-Za-z0-9_-], no padding. Only
 * the SHA-256 hex of the token is stored: 256 random bits need no slow
 * hash. Never log a token or its hash.
 */
export const RESET_TOKEN_BYTES = 32;
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

export function generateResetToken(
  random: (n: number) => Buffer = randomBytes,
): string {
  return random(RESET_TOKEN_BYTES).toString('base64url');
}

/** SHA-256 hex of the token as sent (password_reset_tokens."tokenHash"). */
export function hashResetToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** `FRONTEND_URL + linkPath + '#token=' + token`; the fragment stays in the browser. */
export function resetLink(
  frontendUrl: string,
  linkPath: string,
  token: string,
): string {
  return `${frontendUrl.replace(/\/+$/, '')}${linkPath}#token=${token}`;
}
