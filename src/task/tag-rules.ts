import { API_CONTRACT } from 'src/common/api-contract';

const T = API_CONTRACT.tags;
export type TagColor = (typeof T.colors)[number];

/** A tag name as it is saved: no leading #, single spaces. Pure. */
export function cleanTagName(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/^#\s*/, '');
}

/** What makes two names the same tag. */
export const tagKey = (name: string) => name.toLowerCase();

/**
 * The color of a new tag: the first one of `newColors` not used yet, else the
 * least used (the earlier of a tie). The FE has the same rule for its preview.
 */
export function nextTagColor(used: readonly string[]): TagColor {
  const count = (c: string) => used.filter((u) => u === c).length;
  return T.newColors.reduce<TagColor>(
    (best, c) => (count(c) < count(best) ? c : best),
    T.newColors[0],
  );
}

/**
 * The project of a `project:<id>:up-next` or `project:<id>:board` list; null
 * for the lists without one; undefined for anything else. Pure.
 */
export function tagListProject(list: string): string | null | undefined {
  if ((T.lists as readonly string[]).includes(list)) return null;
  return /^project:([^:\s]{1,100}):(?:up-next|board)$/.exec(list)?.[1];
}
