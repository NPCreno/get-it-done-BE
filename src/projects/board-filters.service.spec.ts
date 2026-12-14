import { DEFAULT_BOARD_FILTERS, normalizeSaved } from './board-filters.service';

describe('normalizeSaved (FEAT-15a)', () => {
  it('defaults for an empty or broken row', () => {
    expect(normalizeSaved({}, 'manual')).toEqual(DEFAULT_BOARD_FILTERS);
    expect(normalizeSaved(null, undefined)).toEqual(DEFAULT_BOARD_FILTERS);
    expect(normalizeSaved('x', 'title')).toEqual(DEFAULT_BOARD_FILTERS);
  });
  it('drops unknown values, keeps contract order, caps q', () => {
    expect(
      normalizeSaved(
        {
          status: ['Complete', 'Done', 'Pending'],
          priority: 'High',
          due: ['none', 'overdue'],
          assignee: 'someone',
          q: 'x'.repeat(150),
          extra: true,
        },
        'priority',
      ),
    ).toEqual({
      filters: {
        status: ['Pending', 'Complete'],
        priority: [],
        due: ['overdue', 'none'],
        assignee: 'anyone',
        q: 'x'.repeat(100),
      },
      sort: 'priority',
    });
  });
});
