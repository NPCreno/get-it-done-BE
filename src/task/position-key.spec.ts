import { isPositionKey, keyBetween, spreadKeys } from './position-key';

describe('position keys (FEAT-15a)', () => {
  it('keyBetween puts a key strictly between its neighbours', () => {
    const pairs: [string | null, string | null][] = [
      [null, null],
      [null, 'V'],
      ['V', null],
      ['V', 'W'],
      ['V', 'V1'],
      ['1', '2'],
      [null, '1'],
      [null, '01'],
      ['zz', null],
      ['a0V', 'a1'],
    ];
    for (const [a, b] of pairs) {
      const k = keyBetween(a, b);
      expect(isPositionKey(k)).toBe(true);
      if (a !== null) expect(a < k).toBe(true);
      if (b !== null) expect(k < b).toBe(true);
    }
  });

  it('keeps working after many inserts at the top, the bottom and one spot', () => {
    let top = keyBetween(null, null);
    let bottom = top;
    const keys = [top];
    for (let i = 0; i < 300; i++) {
      top = keyBetween(null, top);
      bottom = keyBetween(bottom, null);
      keys.push(top, bottom);
    }
    const lo = keys[0];
    let hi = keyBetween(lo, null);
    for (let i = 0; i < 300; i++) {
      hi = keyBetween(lo, hi);
      keys.push(hi);
    }
    const sorted = [...keys].sort();
    expect(new Set(keys).size).toBe(keys.length);
    expect(sorted[0]).toBe(top);
    expect(sorted[sorted.length - 1]).toBe(bottom);
    expect(keys.every(isPositionKey)).toBe(true);
    // Growth stays modest (about one digit per five halvings).
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThan(80);
  });

  it('refuses a wrong order or an invalid key', () => {
    expect(() => keyBetween('W', 'V')).toThrow();
    expect(() => keyBetween('V', 'V')).toThrow();
    expect(() => keyBetween('V0', null)).toThrow();
    expect(() => keyBetween('a-b', null)).toThrow();
  });

  it('spreadKeys gives n short keys in order', () => {
    for (const n of [0, 1, 2, 5, 61, 62, 100, 1000]) {
      const keys = spreadKeys(n);
      expect(keys).toHaveLength(n);
      expect(keys.every(isPositionKey)).toBe(true);
      for (let i = 1; i < keys.length; i++)
        expect(keys[i - 1] < keys[i]).toBe(true);
      if (n > 0) expect(keys[n - 1].length).toBeLessThanOrEqual(3);
    }
  });

  it('isPositionKey accepts digits only, without a trailing 0', () => {
    expect(isPositionKey('V')).toBe(true);
    expect(isPositionKey('a01')).toBe(true);
    expect(isPositionKey('')).toBe(false);
    expect(isPositionKey('a0')).toBe(false);
    expect(isPositionKey('a b')).toBe(false);
    expect(isPositionKey(5)).toBe(false);
  });
});
