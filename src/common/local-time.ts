import { BadRequestException, PipeTransform } from '@nestjs/common';

/**
 * Local time for the viewer (R3a; roadmap Phase 4 reuses it). Endpoints take
 * `tz`, an IANA zone name; the default is UTC and an unknown name is 400.
 * Periods are computed here as UTC instants and passed to SQL as
 * timestamptz bounds (`col >= start AND col < end`), which is the same
 * bucketing as `col AT TIME ZONE tz` without sending the name to Postgres.
 * The week starts Monday 00:00 local; the month is the local calendar month.
 */
export const DEFAULT_TZ = 'UTC';
export const TZ_INVALID =
  'tz must be an IANA time zone name, like Asia/Manila.';

let known: Set<string> | null = null;
function knownZones(): Set<string> {
  known ??= new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', 'Etc/UTC']);
  return known;
}

/**
 * A name from Intl.supportedValuesOf('timeZone'), UTC, or an older alias
 * that Intl still resolves (browsers report e.g. Asia/Calcutta).
 */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  if (knownZones().has(tz)) return true;
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Absent -> UTC; anything else must be a valid zone (400 otherwise). */
export function parseTz(tz: unknown): string {
  if (tz === undefined || tz === '') return DEFAULT_TZ;
  if (!isValidTimeZone(tz)) throw new BadRequestException(TZ_INVALID);
  return tz;
}

/** `@Query('tz', TimeZonePipe) tz: string` */
export class TimeZonePipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    return parseTz(value);
  }
}

/**
 * R6a: `@Query('tz', OptionalTimeZonePipe) tz?: string`. Absent ->
 * undefined, so the caller falls back to the user's stored zone
 * (`userZone(users.timeZone)`), then UTC; anything else must be valid (400).
 */
export class OptionalTimeZonePipe
  implements PipeTransform<unknown, string | undefined>
{
  transform(value: unknown): string | undefined {
    if (value === undefined || value === '') return undefined;
    return parseTz(value);
  }
}

/** A stored zone (users.timeZone) that is unset or no longer valid -> UTC. */
export function userZone(tz: string | null | undefined): string {
  return isValidTimeZone(tz) ? tz : DEFAULT_TZ;
}

export interface WallClock {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** The local date and time of `instant` in `tz` (month 1-12, hour 0-23). */
export function wallClock(instant: Date, tz: string): WallClock {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formats.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(instant))
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  return {
    y: p.year,
    mo: p.month,
    d: p.day,
    h: p.hour,
    mi: p.minute,
    s: p.second,
  };
}

/** The zone's offset from UTC at this instant, in ms (UTC+8 -> +8 h). */
function offsetMs(instant: Date, tz: string): number {
  const w = wallClock(instant, tz);
  const wall = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  return wall - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant of local 00:00 on this calendar day (month 1-12; overflowing
 * days and months roll over like Date.UTC). Two passes so a DST change
 * between UTC midnight and local midnight is handled.
 */
export function zonedMidnight(
  year: number,
  month: number,
  day: number,
  tz: string,
): Date {
  return zonedTime(year, month, day, 0, 0, tz);
}

/**
 * The instant of local hh:mm on this calendar day (R4a: 09:00 and 08:00
 * notifications). Same two passes as zonedMidnight.
 */
export function zonedTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let t = wall - offsetMs(new Date(wall), tz);
  t = wall - offsetMs(new Date(t), tz);
  return new Date(t);
}

export interface LocalPeriods {
  /** Monday 00:00 local of the week `now` is in. */
  weekStart: Date;
  /** The next Monday 00:00 local (exclusive). */
  weekEnd: Date;
  /** The 1st 00:00 local of the month `now` is in. */
  monthStart: Date;
  /** The next month's 1st 00:00 local (exclusive). */
  monthEnd: Date;
}

export function localPeriods(now: Date, tz: string): LocalPeriods {
  const w = wallClock(now, tz);
  const dow = new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay(); // 0 = Sunday
  const back = (dow + 6) % 7; // days since Monday
  return {
    weekStart: zonedMidnight(w.y, w.mo, w.d - back, tz),
    weekEnd: zonedMidnight(w.y, w.mo, w.d - back + 7, tz),
    monthStart: zonedMidnight(w.y, w.mo, 1, tz),
    monthEnd: zonedMidnight(w.y, w.mo + 1, 1, tz),
  };
}

/** A calendar date, `yyyy-mm-dd`. */
export type CalendarDate = string;

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * The calendar date of y-mo-d (month 1-12; overflowing days and months roll
 * over like Date.UTC), as `yyyy-mm-dd`.
 */
export function calendarDate(y: number, mo: number, d: number): CalendarDate {
  const n = new Date(Date.UTC(y, mo - 1, d));
  return `${n.getUTCFullYear()}-${pad2(n.getUTCMonth() + 1)}-${pad2(n.getUTCDate())}`;
}

/** BUG-09a: the local calendar date of `instant` in `tz`. */
export function localDate(instant: Date, tz: string): CalendarDate {
  const w = wallClock(instant, tz);
  return calendarDate(w.y, w.mo, w.d);
}

/** `yyyy-mm-dd` -> its parts (month 1-12). */
export function parseCalendarDate(date: CalendarDate): {
  y: number;
  mo: number;
  d: number;
} {
  const [y, mo, d] = date.split('-').map(Number);
  return { y, mo, d };
}

/** BUG-09a: the instant of 23:59 local on this calendar date. */
export function localDayEnd(date: CalendarDate, tz: string): Date {
  const { y, mo, d } = parseCalendarDate(date);
  return zonedTime(y, mo, d, 23, 59, tz);
}

/** R6a: the calendar date `n` days after `date` (n may be negative). */
export function addDays(date: CalendarDate, n: number): CalendarDate {
  const { y, mo, d } = parseCalendarDate(date);
  return calendarDate(y, mo, d + n);
}

/** R6a: local 00:00 of `date` and the next local 00:00 (exclusive), as instants. */
export function dayBounds(
  date: CalendarDate,
  tz: string,
): { start: Date; end: Date } {
  const { y, mo, d } = parseCalendarDate(date);
  return {
    start: zonedMidnight(y, mo, d, tz),
    end: zonedMidnight(y, mo, d + 1, tz),
  };
}

/** R6a: "Mon": the weekday of a calendar date, in English. */
export function weekdayShort(date: CalendarDate): string {
  const { y, mo, d } = parseCalendarDate(date);
  return new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}
