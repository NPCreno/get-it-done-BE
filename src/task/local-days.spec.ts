import { BadRequestException } from '@nestjs/common';
import {
  assertNotFuture,
  bestDayOf,
  daysInMonth,
  MONTH_FUTURE,
  MONTH_INVALID,
  monthBounds,
  parseMonth,
  toLocalDate,
} from './local-days';
import { doneInSql, plannedInSql } from './planned-day';

const message = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return (e as BadRequestException).message;
  }
  throw new Error('expected a 400');
};

describe('month validation (R6a)', () => {
  it('accepts YYYY-MM', () => {
    expect(parseMonth('2026-12')).toEqual({ key: '2026-12', y: 2026, mo: 12 });
    expect(parseMonth('2026-01')).toEqual({ key: '2026-01', y: 2026, mo: 1 });
  });

  it.each([
    undefined,
    '',
    '2026-1',
    '2026-13',
    '2026-00',
    '26-12',
    '2026-12-01',
    202612,
    ['2026-12'],
  ])('rejects %p', (v) => {
    expect(message(() => parseMonth(v))).toBe(MONTH_INVALID);
  });

  it('the current and past months are fine; a later month is 400', () => {
    expect(() =>
      assertNotFuture(parseMonth('2026-12'), '2026-12-07'),
    ).not.toThrow();
    expect(() =>
      assertNotFuture(parseMonth('2025-12'), '2026-12-07'),
    ).not.toThrow();
    expect(
      message(() => assertNotFuture(parseMonth('2027-01'), '2026-12-31')),
    ).toBe(MONTH_FUTURE);
  });

  it('month bounds are local midnights; days in month', () => {
    const m = monthBounds(2026, 12, 'Asia/Manila');
    expect(m.start.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-31T16:00:00.000Z');
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 11)).toBe(30);
  });
});

describe('bestDayOf (R6a)', () => {
  it('highest count; a tie goes to the earliest date; empty is null', () => {
    expect(bestDayOf([])).toBeNull();
    expect(
      bestDayOf([
        { date: '2026-12-05', count: 4 },
        { date: '2026-12-01', count: 2 },
        { date: '2026-12-04', count: 4 },
        { date: '2026-12-06', count: 1 },
      ]),
    ).toEqual({ date: '2026-12-04', count: 4 });
  });
});

describe('toLocalDate (R6a trend bounds)', () => {
  it('a bare date is kept; an instant is its local date', () => {
    expect(toLocalDate('2026-12-07', 'Asia/Manila')).toBe('2026-12-07');
    expect(toLocalDate('2026-12-07T17:00:00.000Z', 'Asia/Manila')).toBe(
      '2026-12-08',
    );
    expect(toLocalDate('2026-12-07T03:00:00.000Z', 'America/New_York')).toBe(
      '2026-12-06',
    );
  });
});

describe('planned-day SQL (shared with the daily summary)', () => {
  it('planned = due in the day or done in it; done needs Complete', () => {
    const done = doneInSql('t', '$2', '$3');
    expect(done).toContain(`t."status" = 'Complete'`);
    expect(done).toContain(`t."completedAt" >= $2::timestamptz`);
    const planned = plannedInSql('t', '$2', '$3');
    expect(planned).toContain(
      `t."due_date" >= ($2::timestamptz AT TIME ZONE 'UTC')`,
    );
    expect(planned).toContain(done);
    expect(doneInSql('', '$2', '$3')).toContain(
      `"completedAt" < $3::timestamptz`,
    );
  });
});
