import {
  CalendarDate,
  calendarDate,
  localDate,
  localDayEnd,
  parseCalendarDate,
} from 'src/common/local-time';

/**
 * BUG-09a: which local calendar dates a recurring template has a task on.
 * Pure, so the rules are unit-tested with a pinned clock
 * (`recurrence-dates.spec.ts`); TaskGeneratorService does the I/O.
 *
 * - The window is every local date from today through today + 30 (31 dates)
 *   in the owner's zone, so a month end or a missed run never leaves a gap.
 * - `start_date` and `end_date` count by their local calendar date in the
 *   owner's zone, both ends inclusive: the start day always counts, whatever
 *   time it carries.
 * - Day: every date. Week: dates whose weekday is in `repeat_days`. Month:
 *   the start date's day of month, clamped to the month's last day (31 gives
 *   30 Nov and 28 or 29 Feb).
 * - Each task is due 23:59 local on its date.
 */
export const WINDOW_DAYS = 31;

export interface RecurrenceRule {
  repeat_every: string;
  repeat_days?: string[] | null;
  start_date: Date;
  end_date?: Date | null;
}

export interface Occurrence {
  /** The local calendar date, `yyyy-mm-dd` (task_instance_entity.occurrenceDate). */
  date: CalendarDate;
  /** 23:59 local on that date, as an instant (due_date). */
  due: Date;
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

/** The window's local dates: today (local) through today + days - 1. */
export function windowDates(
  now: Date,
  tz: string,
  days = WINDOW_DAYS,
): CalendarDate[] {
  const { y, mo, d } = parseCalendarDate(localDate(now, tz));
  return Array.from({ length: days }, (_, i) => calendarDate(y, mo, d + i));
}

/** The weekday of a calendar date (0 = Sunday), independent of any zone. */
export function weekdayOf(date: CalendarDate): number {
  const { y, mo, d } = parseCalendarDate(date);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

/** The last day of a month (month 1-12). */
export function lastDayOfMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export function occurrenceDates(
  rule: RecurrenceRule,
  now: Date,
  tz: string,
): CalendarDate[] {
  const start = localDate(rule.start_date, tz);
  const end = rule.end_date ? localDate(rule.end_date, tz) : null;
  // yyyy-mm-dd strings compare as dates.
  const dates = windowDates(now, tz).filter(
    (date) => date >= start && (end === null || date <= end),
  );
  switch (rule.repeat_every) {
    case 'Day':
      return dates;
    case 'Week': {
      const days = new Set(
        (rule.repeat_days ?? []).map((s) => s.trim().toLowerCase()),
      );
      return dates.filter((date) => days.has(WEEKDAYS[weekdayOf(date)]));
    }
    case 'Month': {
      const dom = parseCalendarDate(start).d;
      return dates.filter((date) => {
        const { y, mo, d } = parseCalendarDate(date);
        return d === Math.min(dom, lastDayOfMonth(y, mo));
      });
    }
    default:
      return [];
  }
}

export function occurrences(
  rule: RecurrenceRule,
  now: Date,
  tz: string,
): Occurrence[] {
  return occurrenceDates(rule, now, tz).map((date) => ({
    date,
    due: localDayEnd(date, tz),
  }));
}
