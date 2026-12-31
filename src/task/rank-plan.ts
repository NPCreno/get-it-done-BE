import { isPositionKey, keyBetween, spreadKeys } from './position-key';

/** Past this length a list's keys are spread out again. */
const KEY_MAX = 40;

/** The indexes of a longest strictly increasing run of `keys` (nulls skipped). */
function longestRise(keys: (string | null)[]): Set<number> {
  const tails: number[] = [];
  const prev = new Array<number>(keys.length).fill(-1);
  keys.forEach((k, i) => {
    if (k === null) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((keys[tails[mid]] as string) < k) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i])
    keep.add(i);
  return keep;
}

/**
 * FEAT-23a: the rank rows to write so `ids` read in this order, given the
 * ranks saved now. Tasks already in the right order keep their key, so one
 * drag writes one row. Pure.
 */
export function planRanks(
  ids: readonly string[],
  saved: ReadonlyMap<string, string>,
): Map<string, string> {
  const keys = ids.map((id) => {
    const k = saved.get(id);
    return isPositionKey(k) ? k : null;
  });
  const keep = longestRise(keys);
  const all = (fresh: string[]) => new Map(ids.map((id, i) => [id, fresh[i]]));
  if (keep.size === 0) return all(spreadKeys(ids.length));
  // The kept key at or after each place.
  const next = new Array<string | null>(ids.length + 1).fill(null);
  for (let i = ids.length - 1; i >= 0; i--)
    next[i] = keep.has(i) ? keys[i] : next[i + 1];
  const out = new Map<string, string>();
  let last: string | null = null;
  for (let i = 0; i < ids.length; i++) {
    if (keep.has(i)) {
      last = keys[i];
      continue;
    }
    last = keyBetween(last, next[i]);
    if (last.length > KEY_MAX) return all(spreadKeys(ids.length));
    out.set(ids[i], last);
  }
  return out;
}
