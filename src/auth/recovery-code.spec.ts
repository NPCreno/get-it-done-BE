/** FEAT-12a: recovery code generation, format and normalization. */
import { createHash } from 'crypto';
import {
  formatRecoveryCode,
  generateRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  RECOVERY_CODES_PER_SET,
} from './recovery-code';

const FORMAT = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;

describe('recovery codes (FEAT-12a)', () => {
  it('uses Crockford base32 (no I, L, O, U), 16 characters, 10 a set', () => {
    expect(RECOVERY_CODE_ALPHABET).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
    expect(new Set(RECOVERY_CODE_ALPHABET).size).toBe(32);
    for (const c of 'ILOU') expect(RECOVERY_CODE_ALPHABET).not.toContain(c);
    expect(RECOVERY_CODE_LENGTH).toBe(16);
    expect(RECOVERY_CODES_PER_SET).toBe(10);
  });

  it('a raw code is 16 alphabet characters (80 bits from 10 random bytes)', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRecoveryCode();
      expect(code).toHaveLength(16);
      for (const c of code) expect(RECOVERY_CODE_ALPHABET).toContain(c);
    }
  });

  it('maps every 5 bits to one character', () => {
    const asked: number[] = [];
    const fixed = (byte: number) => (n: number) => {
      asked.push(n);
      return Buffer.alloc(n, byte);
    };
    expect(generateRecoveryCode(fixed(0))).toBe('0'.repeat(16));
    expect(generateRecoveryCode(fixed(0xff))).toBe('Z'.repeat(16));
    expect(asked).toEqual([10, 10]);
    // 0x08 0x86 0x42 0x98 0xe8 = 00001 00010 00011 00100 00101 00110 00111 01000
    const bytes = Buffer.from([0x08, 0x86, 0x42, 0x98, 0xe8, 0, 0, 0, 0, 0]);
    expect(generateRecoveryCode(() => bytes)).toBe('12345678' + '0'.repeat(8));
  });

  it('formats as XXXX-XXXX-XXXX-XXXX', () => {
    expect(formatRecoveryCode('ABCD1234EFGH5678')).toBe('ABCD-1234-EFGH-5678');
    expect(formatRecoveryCode(generateRecoveryCode())).toMatch(FORMAT);
  });

  it('a set is 10 distinct formatted codes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(FORMAT);
  });

  it('a set stays distinct when the random source repeats', () => {
    let i = 0;
    // Every value comes twice: 0,0,1,1,2,2,...
    const repeating = (n: number) => Buffer.alloc(n, Math.floor(i++ / 2));
    const codes = generateRecoveryCodes(repeating);
    expect(new Set(codes).size).toBe(10);
  });

  it('normalizes case, spaces, dashes and the look-alike letters', () => {
    expect(normalizeRecoveryCode('abcd-efgh-jkmn-pqrs')).toBe(
      'ABCDEFGHJKMNPQRS',
    );
    expect(normalizeRecoveryCode(' ab cd\tef-gh--jk ')).toBe('ABCDEFGHJK');
    expect(normalizeRecoveryCode('oO0-iIlL1')).toBe('000' + '11111');
    // U is not in the alphabet and is not mapped: it simply matches nothing.
    expect(normalizeRecoveryCode('u')).toBe('U');
  });

  it('hashes the normalized code with SHA-256 (hex)', () => {
    const sha = (s: string) => createHash('sha256').update(s).digest('hex');
    expect(hashRecoveryCode('ABCD-1234-EFGH-5678')).toBe(
      sha('ABCD1234EFGH5678'),
    );
    expect(hashRecoveryCode('abcd 1234 efgh 5678')).toBe(
      hashRecoveryCode('ABCD-1234-EFGH-5678'),
    );
    expect(hashRecoveryCode('0O0O-1IL1-0000-1111')).toBe(
      hashRecoveryCode('0000-1111-0000-1111'),
    );
    expect(hashRecoveryCode('ABCD-1234-EFGH-5679')).not.toBe(
      hashRecoveryCode('ABCD-1234-EFGH-5678'),
    );
    expect(hashRecoveryCode('x')).toMatch(/^[0-9a-f]{64}$/);
  });
});
