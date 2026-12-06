import { identityLocked } from './identity-rule';

/** The six-month name / username rule (FEAT-10a, BUG-10), clock pinned. */
describe('identityLocked (BUG-10)', () => {
  const now = new Date('2026-12-06T10:00:00Z');

  it('null or undefined (never changed): a new account can rename', () => {
    expect(identityLocked(null, now)).toBe(false);
    expect(identityLocked(undefined, now)).toBe(false);
  });

  it('changed within six months: locked', () => {
    expect(identityLocked(new Date('2026-12-06T09:59:00Z'), now)).toBe(true);
    expect(identityLocked(new Date('2026-07-01T00:00:00Z'), now)).toBe(true);
  });

  it('changed more than six months ago: allowed', () => {
    expect(identityLocked(new Date('2026-06-06T09:59:00Z'), now)).toBe(false);
    expect(identityLocked(new Date('2025-01-01T00:00:00Z'), now)).toBe(false);
  });
});
