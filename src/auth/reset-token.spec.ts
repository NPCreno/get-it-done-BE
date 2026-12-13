import { createHash } from 'crypto';
import {
  generateResetToken,
  hashResetToken,
  RESET_TOKEN_BYTES,
  RESET_TOKEN_PATTERN,
  resetLink,
} from './reset-token';
import { API_CONTRACT } from 'src/common/api-contract';

describe('reset tokens (FEAT-02a)', () => {
  it('is 32 random bytes as base64url: 43 characters, no padding', () => {
    for (let i = 0; i < 50; i++) {
      const t = generateResetToken();
      expect(t).toHaveLength(43);
      expect(t).toMatch(RESET_TOKEN_PATTERN);
      expect(t).not.toContain('=');
      expect(Buffer.from(t, 'base64url')).toHaveLength(RESET_TOKEN_BYTES);
      expect(t.length).toBeLessThanOrEqual(API_CONTRACT.passwordReset.tokenMax);
    }
  });

  it('uses the random source it is given (32 bytes)', () => {
    const random = jest.fn((n: number) => Buffer.alloc(n, 0xff));
    expect(generateResetToken(random)).toBe('_'.repeat(42) + '8');
    expect(random).toHaveBeenCalledWith(32);
  });

  it('two tokens differ', () => {
    const seen = new Set(
      Array.from({ length: 200 }, () => generateResetToken()),
    );
    expect(seen.size).toBe(200);
  });

  it('the hash is SHA-256 hex of the token as sent', () => {
    const t = generateResetToken();
    const h = hashResetToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(createHash('sha256').update(t).digest('hex'));
    expect(h).not.toContain(t);
    expect(hashResetToken(t)).toBe(h);
    // No normalisation: a changed character is another token.
    expect(hashResetToken(t.toUpperCase())).not.toBe(h);
  });

  it('the link puts the token in the fragment', () => {
    expect(
      resetLink('https://app.example.com', '/reset-password', 'abc_-1'),
    ).toBe('https://app.example.com/reset-password#token=abc_-1');
    expect(resetLink('http://localhost:3000/', '/reset-password', 'x')).toBe(
      'http://localhost:3000/reset-password#token=x',
    );
  });
});
