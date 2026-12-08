import {
  computeStreak,
  isLongestRun,
  nextMilestone,
  STREAK_MILESTONES,
} from './streak';

const set = (...d: string[]) => new Set(d);

describe('computeStreak (R6a: local dates)', () => {
  it('U3 same day twice gives an identical result', () => {
    const d = set('2026-03-10');
    const a = computeStreak(d, '2026-03-10');
    expect(a).toEqual({ count: 1, start: '2026-03-10', longest: 1 });
    expect(computeStreak(d, '2026-03-10')).toEqual(a);
  });

  it('U4 a continuing run keeps the same start', () => {
    expect(
      computeStreak(set('2026-03-10', '2026-03-11'), '2026-03-11'),
    ).toEqual({ count: 2, start: '2026-03-10', longest: 2 });
    expect(
      computeStreak(
        set('2026-03-10', '2026-03-11', '2026-03-12'),
        '2026-03-12',
      ),
    ).toEqual({ count: 3, start: '2026-03-10', longest: 3 });
  });

  it('U5 a gap starts a new run; longest remembers the old one', () => {
    const run = set('2026-03-01', '2026-03-02', '2026-03-03', '2026-03-10');
    expect(computeStreak(run, '2026-03-10')).toEqual({
      count: 1,
      start: '2026-03-10',
      longest: 3,
    });
  });

  it('U6 month and year boundaries', () => {
    expect(
      computeStreak(
        set('2026-01-30', '2026-01-31', '2026-02-01'),
        '2026-02-01',
      ),
    ).toEqual({ count: 3, start: '2026-01-30', longest: 3 });
    expect(
      computeStreak(set('2025-12-31', '2026-01-01'), '2026-01-01'),
    ).toEqual({ count: 2, start: '2025-12-31', longest: 2 });
  });

  it('U7 today not done yet: the run ending yesterday counts, same start', () => {
    const d = set('2026-03-09', '2026-03-10');
    const sameDay = computeStreak(d, '2026-03-10');
    const nextDay = computeStreak(d, '2026-03-11');
    expect(nextDay).toEqual({ count: 2, start: '2026-03-09', longest: 2 });
    expect(nextDay.start).toBe(sameDay.start);
  });

  it('none: count 0, no start, longest 0', () => {
    expect(computeStreak(set(), '2026-03-10')).toEqual({
      count: 0,
      start: null,
      longest: 0,
    });
  });

  it('a run that ended before yesterday is 0, longest kept', () => {
    expect(
      computeStreak(set('2026-03-01', '2026-03-02'), '2026-03-10'),
    ).toEqual({ count: 0, start: null, longest: 2 });
  });

  it('dates after today are ignored', () => {
    expect(
      computeStreak(
        set('2026-03-10', '2026-03-11', '2026-03-12'),
        '2026-03-10',
      ),
    ).toEqual({ count: 1, start: '2026-03-10', longest: 1 });
  });

  it('isLongest: a run equal to the longest is the longest; 0 never is', () => {
    const equal = computeStreak(
      set('2026-03-01', '2026-03-02', '2026-03-09', '2026-03-10'),
      '2026-03-10',
    );
    expect(equal).toMatchObject({ count: 2, longest: 2 });
    expect(isLongestRun(equal)).toBe(true);
    const shorter = computeStreak(
      set('2026-03-01', '2026-03-02', '2026-03-03', '2026-03-10'),
      '2026-03-10',
    );
    expect(isLongestRun(shorter)).toBe(false);
    expect(isLongestRun({ count: 0, longest: 0 })).toBe(false);
  });
});

describe('streak milestones (R6a)', () => {
  it('come from notification.rules.json, ascending', () => {
    expect(STREAK_MILESTONES).toEqual([1, 3, 7]);
  });

  it('nextMilestone is the next threshold above count, null after the last', () => {
    expect(nextMilestone(0)).toBe(1);
    expect(nextMilestone(1)).toBe(3);
    expect(nextMilestone(2)).toBe(3);
    expect(nextMilestone(5)).toBe(7);
    expect(nextMilestone(7)).toBeNull();
    expect(nextMilestone(40)).toBeNull();
  });
});
