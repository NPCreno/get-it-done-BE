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
