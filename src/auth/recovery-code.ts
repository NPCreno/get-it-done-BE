import { createHash, randomBytes } from 'crypto';
import { API_CONTRACT } from 'src/common/api-contract';

/**
 * FEAT-12a: one-time recovery codes for a forgotten password. A code is 16
 * characters of Crockford base32 (no I, L, O, U): 80 random bits from
 * crypto.randomBytes, shown as XXXX-XXXX-XXXX-XXXX. Only the SHA-256 of the
 * normalized code is stored: 80 random bits need no slow hash, and a fast
 * one keeps a recover attempt cheap. Never log a code or its hash.
 */
export const RECOVERY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_CODE_LENGTH = API_CONTRACT.recovery.codeLength;
export const RECOVERY_CODES_PER_SET = API_CONTRACT.recovery.codesPerSet;

/** 16 raw characters (no dashes) from 10 random bytes, 5 bits each. */
export function generateRecoveryCode(
  random: (n: number) => Buffer = randomBytes,
): string {
  const bytes = random(10);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += RECOVERY_CODE_ALPHABET[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return out;
}

/** XXXX-XXXX-XXXX-XXXX (from a raw or already normalized code). */
export function formatRecoveryCode(code: string): string {
  const raw = normalizeRecoveryCode(code);
  return raw.match(/.{1,4}/g)?.join('-') ?? '';
}

/**
 * What the user typed, as stored: upper-case, spaces and dashes removed,
 * the look-alikes O -> 0 and I, L -> 1. Anything else stays (and then
 * simply matches nothing).
 */
export function normalizeRecoveryCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

/** SHA-256 hex of the normalized code (recovery_codes."codeHash"). */
export function hashRecoveryCode(input: string): string {
  return createHash('sha256')
    .update(normalizeRecoveryCode(input))
    .digest('hex');
}

/** A new set: RECOVERY_CODES_PER_SET distinct codes, formatted. */
export function generateRecoveryCodes(
  random: (n: number) => Buffer = randomBytes,
): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODES_PER_SET) {
    codes.add(formatRecoveryCode(generateRecoveryCode(random)));
  }
  return [...codes];
}
