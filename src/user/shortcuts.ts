import { API_CONTRACT } from 'src/common/api-contract';

/** FEAT-34: what a person changed about their keyboard shortcuts. */
export interface Shortcuts {
  /** Keys without Ctrl, Cmd or Alt work (off for screen readers). */
  single: boolean;
  tips: boolean;
  /** Only what differs from the defaults; null = no key. */
  keys: Record<string, string | null>;
}

const { defaults, keyPattern } = API_CONTRACT.shortcuts;
const KEY = new RegExp(keyPattern);
const FIELDS = ['keys', 'single', 'tips'];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Exactly {single, tips, keys}: known actions, well-formed keys, none twice. */
export function isShortcuts(v: unknown): v is Shortcuts {
  if (!isObject(v) || Object.keys(v).sort().join() !== FIELDS.join())
    return false;
  if (typeof v.single !== 'boolean' || typeof v.tips !== 'boolean')
    return false;
  if (!isObject(v.keys)) return false;
  const seen = new Set<string>();
  return Object.entries(v.keys).every(([action, key]) => {
    if (!Object.hasOwn(defaults, action)) return false;
    if (key === null) return true;
    if (typeof key !== 'string' || !KEY.test(key) || seen.has(key))
      return false;
    seen.add(key);
    return true;
  });
}
