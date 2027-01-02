import { firstLoop, LinkPair, reach } from './task-link-graph';

const l = (before: string, after: string): LinkPair => ({ before, after });
const chain = [l('a', 'b'), l('b', 'c'), l('b', 'd')];

describe('task link graph (FEAT-32)', () => {
  it('reaches everything on one side, however far', () => {
    expect([...reach(chain, ['a'], 'after')].sort()).toEqual(['b', 'c', 'd']);
    expect([...reach(chain, ['c', 'd'], 'before')].sort()).toEqual(['a', 'b']);
    expect(reach(chain, ['c'], 'after').size).toBe(0);
  });

  it('finds the link that closes a circle, also among the new ones', () => {
    expect(firstLoop(chain, [l('a', 'c')])).toBeNull();
    expect(firstLoop(chain, [l('c', 'a')])).toEqual(l('c', 'a'));
    expect(firstLoop([], [l('x', 'x')])).toEqual(l('x', 'x'));
    expect(firstLoop([], [l('x', 'y'), l('y', 'z'), l('z', 'x')])).toEqual(
      l('z', 'x'),
    );
  });

  it('a long chain is fine', () => {
    const long = Array.from({ length: 5000 }, (_, i) =>
      l(`t${i}`, `t${i + 1}`),
    );
    expect(firstLoop(long, [l('t5000', 't0')])).not.toBeNull();
  });
});
