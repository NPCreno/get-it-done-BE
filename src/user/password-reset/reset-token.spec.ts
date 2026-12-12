import { hashSecret } from 'src/tokens/pat-format';
import {
  generateResetToken,
  parseResetToken,
  RESET_MARKER,
  resetLink,
  secretMatches,
} from './reset-token';

describe('reset token format (FEAT-01a)', () => {
  it('R1 generates gid_prt_<prefix>_<secret>, storing only the hash', () => {
    const t = generateResetToken();
    expect(t.token.startsWith(RESET_MARKER)).toBe(true);
    const parsed = parseResetToken(t.token);
    expect(parsed?.prefix).toBe(t.prefix);
    expect(t.secretHash).toBe(hashSecret(parsed!.secret));
    expect(t.token).not.toContain(t.secretHash);
    expect(secretMatches(parsed!.secret, t.secretHash)).toBe(true);
    expect(secretMatches(parsed!.secret + 'x', t.secretHash)).toBe(false);
  });

  it.each([
    undefined,
    '',
    'gid_pat_ABCDEFGHIJ_' + 'a'.repeat(43),
    'gid_prt_short_' + 'a'.repeat(43),
    'gid_prt_ABCDEFGHIJ_' + 'a'.repeat(42),
    'x'.repeat(200),
  ])('R2 rejects %p', (value) => {
    expect(parseResetToken(value)).toBeNull();
  });

  it('R3 the link carries the token in the fragment, never the query', () => {
    const link = resetLink('https://app.example.com/', 'gid_prt_X');
    expect(link).toBe('https://app.example.com/reset-password#token=gid_prt_X');
    expect(new URL(link).search).toBe('');
  });
});
