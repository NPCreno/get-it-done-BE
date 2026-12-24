import { BadRequestException } from '@nestjs/common';
import { API_CONTRACT } from 'src/common/api-contract';
import { likeEscape, parseSearchQuery } from './search-query';

const S = API_CONTRACT.search;

describe('parseSearchQuery (FEAT-20a)', () => {
  it('trims, collapses whitespace and lower-cases distinct words', () => {
    expect(parseSearchQuery('  Buy   milk buy ', undefined)).toEqual({
      text: 'Buy milk buy',
      words: ['buy', 'milk'],
      limit: S.limitDefault,
    });
  });

  it('searches nothing for a missing or short q', () => {
    for (const q of [undefined, '', ' ', 'a', ['ab']]) {
      expect(parseSearchQuery(q, undefined)).toEqual({
        text: '',
        words: [],
        limit: S.limitDefault,
      });
    }
  });

  it('keeps at most queryWordsMax words', () => {
    expect(parseSearchQuery('a b c d e f g', undefined).words).toHaveLength(
      S.queryWordsMax,
    );
  });

  it('refuses a q over queryMax', () => {
    expect(() =>
      parseSearchQuery('x'.repeat(S.queryMax + 1), undefined),
    ).toThrow(new BadRequestException(S.messages.queryTooLong));
    expect(
      parseSearchQuery('x'.repeat(S.queryMax), undefined).text,
    ).toHaveLength(S.queryMax);
  });

  it('takes limit 1..limitMax and refuses anything else', () => {
    expect(parseSearchQuery('milk', '1').limit).toBe(1);
    expect(parseSearchQuery('milk', String(S.limitMax)).limit).toBe(S.limitMax);
    expect(parseSearchQuery('milk', '').limit).toBe(S.limitDefault);
    for (const bad of [
      '0',
      String(S.limitMax + 1),
      '-1',
      '2.5',
      'ten',
      ['3'],
    ]) {
      expect(() => parseSearchQuery('milk', bad)).toThrow(
        new BadRequestException(S.messages.badLimit),
      );
    }
  });

  it('likeEscape makes wildcards literal', () => {
    expect(likeEscape('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});
