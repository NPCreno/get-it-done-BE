import { planRanks } from './rank-plan';

const apply = (saved: Map<string, string>, writes: Map<string, string>) =>
  new Map([...saved, ...writes]);
const read = (ranks: Map<string, string>) =>
  [...ranks.entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([id]) => id);

describe('planRanks (FEAT-23a)', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const base = planRanks(ids, new Map());

  it('gives a new list one key per task, in order', () => {
    expect(base.size).toBe(6);
    expect(read(base)).toEqual(ids);
    expect(planRanks([], new Map()).size).toBe(0);
  });

  it('writes nothing when the order is unchanged', () => {
    expect(planRanks(ids, base).size).toBe(0);
  });

  it.each([
    [['f', 'a', 'b', 'c', 'd', 'e'], 'f'],
    [['b', 'c', 'd', 'e', 'f', 'a'], 'a'],
    [['a', 'b', 'e', 'c', 'd', 'f'], 'e'],
  ])('one move writes one row: %j', (order, moved) => {
    const writes = planRanks(order, base);
    expect([...writes.keys()]).toEqual([moved]);
    expect(read(apply(base, writes))).toEqual(order);
  });

  it('places tasks new to the list, wherever they are', () => {
    const order = ['x', 'a', 'b', 'y', 'z', 'c', 'd', 'e', 'f', 'w'];
    const writes = planRanks(order, base);
    expect([...writes.keys()].sort()).toEqual(['w', 'x', 'y', 'z']);
    expect(read(apply(base, writes))).toEqual(order);
  });

  it('ignores a bad saved key', () => {
    const saved = new Map(base).set('c', 'not a key!');
    const writes = planRanks(ids, saved);
    expect([...writes.keys()]).toEqual(['c']);
    expect(read(apply(saved, writes))).toEqual(ids);
  });

  it('stays right over many moves in one spot, with short keys', () => {
    let saved = base;
    let order = [...ids];
    for (let i = 0; i < 600; i++) {
      // Always the last task into second place: the same gap every time.
      order = [order[0], order[5], ...order.slice(1, 5)];
      saved = apply(saved, planRanks(order, saved));
      expect(read(saved)).toEqual(order);
    }
    expect(Math.max(...[...saved.values()].map((k) => k.length))).toBeLessThan(
      42,
    );
  });
});
