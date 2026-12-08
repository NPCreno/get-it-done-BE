import { BadRequestException } from '@nestjs/common';
import { CalendarDate, localDate, zonedMidnight } from 'src/common/local-time';
import { API_CONTRACT } from 'src/common/api-contract';

/**
 * R6a (roadmap Phase 4): the dashboard's local days. Completion time is
 * `completedAt`, never `updatedAt`. Rows are filtered with local-day bounds
 * computed here as UTC instants (index friendly) and grouped in SQL by
 * `localDaySql` (the same day, as long as Postgres and Intl agree on the
 * zone's rules).
 */

export const MONTH_PATTERN = new RegExp(API_CONTRACT.dashboard.monthPattern);
export const MONTH_INVALID = 'month must be YYYY-MM.';
export const MONTH_FUTURE = "month can't be in the future.";

/** `yyyy-mm-dd` of a timestamptz column in the zone bound to `tzParam`. */
export function localDaySql(column: string, tzParam: string): string {
  return `to_char((${column} AT TIME ZONE ${tzParam}), 'YYYY-MM-DD')`;
}

export interface Month {
  /** `yyyy-mm` */
  key: string;
  y: number;
  /** 1-12 */
  mo: number;
}

/** `month=YYYY-MM` (required); anything else is 400. */
export function parseMonth(value: unknown): Month {
  if (typeof value !== 'string' || !MONTH_PATTERN.test(value))
    throw new BadRequestException(MONTH_INVALID);
  const [y, mo] = value.split('-').map(Number);
  return { key: value, y, mo };
}

/** 400 when `month` is after the month `today` is in. */
export function assertNotFuture(month: Month, today: CalendarDate): void {
  if (month.key > today.slice(0, 7))
    throw new BadRequestException(MONTH_FUTURE);
}

/** The local month's 1st 00:00 and the next month's 1st 00:00 (exclusive). */
export function monthBounds(
  y: number,
  mo: number,
  tz: string,
): { start: Date; end: Date } {
  return {
    start: zonedMidnight(y, mo, 1, tz),
    end: zonedMidnight(y, mo + 1, 1, tz),
  };
}

/** Days in a month (month 1-12). */
export function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export interface DayCount {
  date: CalendarDate;
  count: number;
}

/** The highest count; on a tie, the earliest date. Null when empty. */
export function bestDayOf(days: DayCount[]): DayCount | null {
  let best: DayCount | null = null;
  for (const d of days) {
    if (
      !best ||
      d.count > best.count ||
      (d.count === best.count && d.date < best.date)
    )
      best = d;
  }
  return best ? { date: best.date, count: best.count } : null;
}

/**
 * A trend bound: a bare `yyyy-mm-dd` is that local date; an instant is the
 * local date it falls on in `tz`. Callers validate the input first.
 */
export function toLocalDate(input: string, tz: string): CalendarDate {
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  return localDate(new Date(input), tz);
}

/**
 * RD-5a: the longest run of consecutive dates in `dates` (any order, may
 * repeat). The caller passes one month's active days, so a run that crosses
 * the month edge counts only its days inside the month.
 */
export function longestRun(dates: CalendarDate[]): number {
  const DAY = 86_400_000;
  const days = [
    ...new Set(
      dates.map((date) => {
        const [y, mo, d] = date.split('-').map(Number);
        return Date.UTC(y, mo - 1, d) / DAY;
      }),
    ),
  ].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }
  return longest;
}

/**
 * RD-5a: the review's "out of N days": the days in the month, or for the
 * current month the days so far, today included. `today` is the local date.
 */
export function reviewDays(month: Month, today: CalendarDate): number {
  if (month.key === today.slice(0, 7)) return Number(today.slice(8, 10));
  return daysInMonth(month.y, month.mo);
}

/** RD-5a: the month before. */
export function previousMonth(month: Month): Month {
  const y = month.mo === 1 ? month.y - 1 : month.y;
  const mo = month.mo === 1 ? 12 : month.mo - 1;
  return { key: `${y}-${String(mo).padStart(2, '0')}`, y, mo };
}
