import { BadRequestException } from '@nestjs/common';
import { API_CONTRACT } from 'src/common/api-contract';

const S = API_CONTRACT.search;

export interface SearchQuery {
  /** Trimmed, inner whitespace collapsed; '' when too short to search. */
  text: string;
  /** Distinct lower-cased words, at most queryWordsMax. */
  words: string[];
  limit: number;
}

/**
 * FEAT-20a: reads `q` and `limit` from the query string. A missing or short
 * `q` is not an error (the palette asks as the user types): it searches
 * nothing. Too long, or a `limit` that is not 1..limitMax, is 400.
 */
export function parseSearchQuery(q: unknown, limit: unknown): SearchQuery {
  const raw = typeof q === 'string' ? q : '';
  const text = raw.trim().replace(/\s+/g, ' ');
  if (text.length > S.queryMax)
    throw new BadRequestException(S.messages.queryTooLong);
  let n: number = S.limitDefault;
  if (limit !== undefined && limit !== '') {
    if (typeof limit !== 'string' || !/^\d{1,2}$/.test(limit))
      throw new BadRequestException(S.messages.badLimit);
    n = Number(limit);
    if (n < 1 || n > S.limitMax)
      throw new BadRequestException(S.messages.badLimit);
  }
  if (text.length < S.queryMin) return { text: '', words: [], limit: n };
  const words = [...new Set(text.toLowerCase().split(' '))].slice(
    0,
    S.queryWordsMax,
  );
  return { text, words, limit: n };
}

/** Escapes LIKE wildcards so each word is a plain substring match. */
export const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
