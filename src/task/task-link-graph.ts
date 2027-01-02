/**
 * FEAT-32: the order of tasks as plain edges, `before` then `after`. Pure,
 * unit tested.
 */
export interface LinkPair {
  before: string;
  after: string;
}

type Side = 'after' | 'before';

/** Everything that comes after (or before) any of `from`, themselves left out. */
export function reach(
  edges: readonly LinkPair[],
  from: readonly string[],
  side: Side,
): Set<string> {
  const back: Side = side === 'after' ? 'before' : 'after';
  const next = new Map<string, string[]>();
  for (const e of edges) {
    const list = next.get(e[back]);
    if (list) list.push(e[side]);
    else next.set(e[back], [e[side]]);
  }
  const seen = new Set<string>();
  const todo = [...from];
  for (let id = todo.pop(); id !== undefined; id = todo.pop())
    for (const n of next.get(id) ?? [])
      if (!seen.has(n)) {
        seen.add(n);
        todo.push(n);
      }
  return seen;
}

/** The first of `add` that would close a circle with the ones before it, or null. */
export function firstLoop(
  edges: readonly LinkPair[],
  add: readonly LinkPair[],
): LinkPair | null {
  const all = [...edges];
  for (const link of add) {
    if (
      link.before === link.after ||
      reach(all, [link.after], 'after').has(link.before)
    )
      return link;
    all.push(link);
  }
  return null;
}
