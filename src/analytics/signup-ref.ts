import { API_CONTRACT } from 'src/common/api-contract';

const PATTERN = new RegExp(API_CONTRACT.analytics.refPattern);

/**
 * ANL-01: a campaign tag sent with a signup, lower-cased and trimmed. Anything
 * that doesn't fit analytics.refPattern becomes undefined (no ref), never an
 * error: a bad tag must not fail a signup.
 */
export function normalizeRef(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  return PATTERN.test(v) ? v : undefined;
}

/** For class-transformer's @Transform. */
export const refTransform = ({ value }: { value: unknown }) =>
  normalizeRef(value);
