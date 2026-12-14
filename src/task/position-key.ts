/**
 * FEAT-15a: manual order on a board as fractional keys. A key is a string of
 * base-62 digits (`0-9A-Za-z`, in byte order) read as the fraction 0.<key>,
 * so keys sort as plain strings (the column is COLLATE "C"; JS `<` agrees).
 * A key never ends in '0', so there is always room before it. Pure.
 */
export const DIGITS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const KEY_PATTERN = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

export function isPositionKey(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 512 && KEY_PATTERN.test(v);
}

const digit = (c: string | undefined) => (c ? DIGITS.indexOf(c) : 0);

/** A key strictly between `a` ('' = 0) and `b` (null = 1). */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = digit(a[0]);
  const db = b !== null ? digit(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

/**
 * A key after `before` and before `after` (either may be null: the start or
 * the end of the board). Throws when the order is wrong or a key is invalid.
 */
export function keyBetween(
  before: string | null,
  after: string | null,
): string {
  if (before !== null && !isPositionKey(before))
    throw new Error(`invalid key: ${String(before)}`);
  if (after !== null && !isPositionKey(after))
    throw new Error(`invalid key: ${String(after)}`);
  if (before !== null && after !== null && before >= after)
    throw new Error(`${before} >= ${after}`);
  return midpoint(before ?? '', after);
}

/**
 * `n` short, evenly spaced keys in order: the width is the fewest digits that
 * fit n + 1 gaps plus one spare digit; trailing zeros are dropped (the value
 * stays the same, so the order does too).
 */
export function spreadKeys(n: number): string[] {
  if (!Number.isInteger(n) || n < 0) throw new Error(`bad count: ${n}`);
  if (n === 0) return [];
  let width = 1;
  while (BASE ** width < (n + 1) * BASE) width++;
  const span = BigInt(BASE) ** BigInt(width);
  const keys: string[] = [];
  for (let i = 1; i <= n; i++) {
    let v = (span * BigInt(i)) / BigInt(n + 1);
    let s = '';
    for (let d = 0; d < width; d++) {
      s = DIGITS[Number(v % BigInt(BASE))] + s;
      v /= BigInt(BASE);
    }
    keys.push(s.replace(/0+$/, ''));
  }
  return keys;
}
