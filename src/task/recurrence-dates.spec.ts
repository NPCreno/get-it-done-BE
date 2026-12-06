import { localDate, localDayEnd, zonedTime } from 'src/common/local-time';
import {
  lastDayOfMonth,
  occurrenceDates,
  occurrences,
  RecurrenceRule,
  weekdayOf,
  windowDates,
} from './recurrence-dates';

/**
 * BUG-09a: the recurring rules as pure functions. Every test passes a fixed
 * `now`, so nothing depends on today's date.
 */
const ZONES = ['Asia/Manila', 'America/New_York', 'UTC'] as const;

/** Local hh:mm on y-mo-d in tz, as an instant. */
const at = (tz: string, y: number, mo: number, d: number, h = 12, mi = 0) =>
  zonedTime(y, mo, d, h, mi, tz);

const rule = (r: Partial<RecurrenceRule>): RecurrenceRule => ({
  repeat_every: 'Day',
  repeat_days: null,
  start_date: new Date('2020-01-01T00:00:00Z'),
  end_date: null,
  ...r,
});

describe('recurrence dates (BUG-09a)', () => {
  describe.each(ZONES)('%s', (tz) => {
    // 14:00 local on 30 Nov 2026, the last day of a month.
    const now = at(tz, 2026, 11, 30, 14, 0);

    it('the window is 31 local dates from today', () => {
      const w = windowDates(now, tz);
      expect(w).toHaveLength(31);
      expect(w[0]).toBe('2026-11-30');
      expect(w[30]).toBe('2026-12-30');
    });

    it('Day: a start with a time on the last day of a month counts that day', () => {
      const dates = occurrenceDates(
        rule({ repeat_every: 'Day', start_date: now }),
        now,
        tz,
      );
      expect(dates).toHaveLength(31);
      expect(dates[0]).toBe('2026-11-30');
      expect(dates[30]).toBe('2026-12-30');
    });

    it('Day: a start late in the local day still counts that day', () => {
      const late = at(tz, 2026, 11, 30, 23, 30);
      expect(
        occurrenceDates(
          rule({ repeat_every: 'Day', start_date: late }),
          now,
          tz,
        )[0],
      ).toBe('2026-11-30');
    });

    it('Day: a future start begins on its own date', () => {
      const dates = occurrenceDates(
        rule({ start_date: at(tz, 2026, 12, 10, 8) }),
        now,
        tz,
      );
      expect(dates[0]).toBe('2026-12-10');
      expect(dates).toHaveLength(21);
    });

    it('the end date is inclusive (by its local date)', () => {
      const dates = occurrenceDates(
        rule({ start_date: now, end_date: at(tz, 2026, 12, 5, 0, 1) }),
        now,
        tz,
      );
      expect(dates).toEqual([
        '2026-11-30',
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-05',
      ]);
    });

    it('an end date before today gives nothing', () => {
      expect(
        occurrenceDates(
          rule({ end_date: at(tz, 2026, 11, 29, 23, 59) }),
          now,
          tz,
        ),
      ).toEqual([]);
    });

    it('Week: only the chosen weekdays (case-insensitive)', () => {
      const dates = occurrenceDates(
        rule({
          repeat_every: 'Week',
          repeat_days: ['Monday', 'thursday'],
          start_date: now,
        }),
        now,
        tz,
      );
      // 30 Nov 2026 is a Monday.
      expect(dates.slice(0, 4)).toEqual([
        '2026-11-30',
        '2026-12-03',
        '2026-12-07',
        '2026-12-10',
      ]);
      expect(dates).toHaveLength(9);
      for (const d of dates) expect([1, 4]).toContain(weekdayOf(d));
    });

    it('Week: the weekday is the local one, also just after local midnight', () => {
      // Monday 00:30 local is still Sunday in UTC for Manila.
      const monday = at(tz, 2026, 11, 30, 0, 30);
      expect(
        occurrenceDates(
          rule({
            repeat_every: 'Week',
            repeat_days: ['Monday'],
            start_date: monday,
          }),
          monday,
          tz,
        ),
      ).toEqual([
        '2026-11-30',
        '2026-12-07',
        '2026-12-14',
        '2026-12-21',
        '2026-12-28',
      ]);
      expect(localDate(monday, tz)).toBe('2026-11-30');
    });

    it('Week: no days gives nothing', () => {
      expect(occurrenceDates(rule({ repeat_every: 'Week' }), now, tz)).toEqual(
        [],
      );
    });

    it('Month: the start day, also on the start date itself', () => {
      expect(
        occurrenceDates(
          rule({ repeat_every: 'Month', start_date: now }),
          now,
          tz,
        ),
      ).toEqual(['2026-11-30', '2026-12-30']);
    });

    it('Month on the 31st: clamped to 30 Nov and to 28 / 29 Feb', () => {
      const r = rule({
        repeat_every: 'Month',
        start_date: at(tz, 2026, 10, 31, 9),
      });
      expect(occurrenceDates(r, at(tz, 2026, 11, 15), tz)).toEqual([
        '2026-11-30',
      ]);
      expect(occurrenceDates(r, at(tz, 2026, 12, 20), tz)).toEqual([
        '2026-12-31',
      ]);
      expect(occurrenceDates(r, at(tz, 2027, 2, 10), tz)).toEqual([
        '2027-02-28',
      ]);
      expect(occurrenceDates(r, at(tz, 2028, 2, 10), tz)).toEqual([
        '2028-02-29',
      ]);
      // A window spanning Feb and Mar: 28 Feb, then 31 Mar is outside it.
      expect(occurrenceDates(r, at(tz, 2027, 2, 27), tz)).toEqual([
        '2027-02-28',
      ]);
    });

    it('Month on the 29th in a non-leap February: the 28th', () => {
      const r = rule({
        repeat_every: 'Month',
        start_date: at(tz, 2026, 1, 29),
      });
      expect(occurrenceDates(r, at(tz, 2027, 2, 1), tz)).toEqual([
        '2027-02-28',
      ]);
    });

    it('an unknown rule gives nothing', () => {
      expect(occurrenceDates(rule({ repeat_every: 'Year' }), now, tz)).toEqual(
        [],
      );
    });

    it('each occurrence is due 23:59 local on its date', () => {
      for (const o of occurrences(rule({ start_date: now }), now, tz)) {
        expect(localDate(o.due, tz)).toBe(o.date);
        expect(o.due).toEqual(localDayEnd(o.date, tz));
        expect(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: tz,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(o.due),
        ).toBe('23:59');
      }
    });
  });

  it('due 23:59 local as the right UTC instant', () => {
    expect(localDayEnd('2026-11-30', 'Asia/Manila').toISOString()).toBe(
      '2026-11-30T15:59:00.000Z',
    );
    expect(localDayEnd('2026-11-30', 'UTC').toISOString()).toBe(
      '2026-11-30T23:59:00.000Z',
    );
    // New York: EST (UTC-5) in winter, EDT (UTC-4) in summer.
    expect(localDayEnd('2026-11-30', 'America/New_York').toISOString()).toBe(
      '2026-12-01T04:59:00.000Z',
    );
    expect(localDayEnd('2026-07-04', 'America/New_York').toISOString()).toBe(
      '2026-07-05T03:59:00.000Z',
    );
  });

  it('one instant is a different local day per zone', () => {
    // 20:00Z on 30 Nov: already 1 Dec in Manila.
    const now = new Date('2026-11-30T20:00:00Z');
    expect(windowDates(now, 'Asia/Manila')[0]).toBe('2026-12-01');
    expect(windowDates(now, 'UTC')[0]).toBe('2026-11-30');
    expect(windowDates(now, 'America/New_York')[0]).toBe('2026-11-30');
  });

  it('the window crosses a DST change without skipping or repeating a date', () => {
    const now = at('America/New_York', 2026, 10, 20);
    const w = windowDates(now, 'America/New_York');
    expect(new Set(w).size).toBe(31);
    expect(w).toContain('2026-11-01');
    expect(w[30]).toBe('2026-11-19');
  });

  it('lastDayOfMonth and weekdayOf', () => {
    expect(lastDayOfMonth(2026, 11)).toBe(30);
    expect(lastDayOfMonth(2027, 2)).toBe(28);
    expect(lastDayOfMonth(2028, 2)).toBe(29);
    expect(lastDayOfMonth(2026, 12)).toBe(31);
    expect(weekdayOf('2026-11-30')).toBe(1);
    expect(weekdayOf('2026-12-06')).toBe(0);
  });
});
