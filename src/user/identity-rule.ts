/**
 * The six-month rule for name and username changes (FEAT-10a, R4a: the
 * password left it). It reads `users.identityChangedAt`, the last such
 * change. BUG-10: NULL means never changed (signup leaves it null), so a new
 * account can rename once; that change sets it.
 */
export const IDENTITY_LOCK_MONTHS = 6;

export function identityLocked(
  last: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!last) return false;
  const limit = new Date(now);
  limit.setMonth(limit.getMonth() - IDENTITY_LOCK_MONTHS);
  return last > limit;
}
