/**
 * RD-5a: the label of an award key (award-key.ts formats) for the month in
 * review, or null for a key it does not know (the caller skips the row).
 * Pure; the caller logs unknown key types.
 *
 * - `streak:eq:N:<start>` -> "N-day streak"
 * - `achievement:eq:1` -> "First task done"; `achievement:eq:N` -> "N tasks done"
 * - `milestone:every:M:N` -> "N tasks done" (the lifetime count reached)
 */
export function awardLabel(key: string): string | null {
  let m = /^streak:eq:([1-9]\d*):\S+$/.exec(key);
  if (m) return `${m[1]}-day streak`;
  m = /^achievement:eq:([1-9]\d*)$/.exec(key);
  if (m) return m[1] === '1' ? 'First task done' : `${m[1]} tasks done`;
  m = /^milestone:every:[1-9]\d*:([1-9]\d*)$/.exec(key);
  if (m) return `${m[1]} tasks done`;
  return null;
}

/** The kind of a key for logs (`streak:eq`, `foo`); never the whole key. */
export function awardKeyType(key: string): string {
  return key.split(':').slice(0, 2).join(':').slice(0, 40);
}

export interface LabelledAward {
  key: string;
  label: string;
  earnedAt: string;
}

/**
 * Rows (oldest first) with their labels; unknown keys are skipped and
 * reported through `onUnknown`. One row per label, the earliest: an
 * `achievement:eq:N` and a `milestone:every:10:N` both read "N tasks done",
 * and a month can hold several runs that reached the same streak length.
 */
export function labelAwards(
  rows: { key: string; earnedAt: string }[],
  onUnknown: (key: string) => void = () => {},
): LabelledAward[] {
  const seen = new Set<string>();
  const out: LabelledAward[] = [];
  for (const r of rows) {
    const label = awardLabel(r.key);
    if (label === null) {
      onUnknown(r.key);
      continue;
    }
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ key: r.key, label, earnedAt: r.earnedAt });
  }
  return out;
}
