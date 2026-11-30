import {
  DEFAULT_TZ,
  isValidTimeZone,
  wallClock,
  zonedMidnight,
  zonedTime,
} from 'src/common/local-time';

/** R4a: fixed local times, no setting. */
export const REMINDER_HOUR = 9;
export const SUMMARY_HOUR = 8;
/** The overdue rule looks back this many days before today. */
export const OVERDUE_LOOKBACK_DAYS = 7;

export interface LocalDay {
  /** yyyy-mm-dd in the user's zone. */
  date: string;
  /** Local 00:00 as an instant. */
  start: Date;
  /** The next local 00:00 (exclusive). */
  end: Date;
}

export interface ScheduleClock {
  tz: string;
  now: Date;
  today: LocalDay;
  yesterday: LocalDay;
  /** Local 00:00, OVERDUE_LOOKBACK_DAYS before today. */
  lookbackStart: Date;
  /** Today's local 09:00 (task reminders). */
  reminderAt: Date;
  /** Today's local 08:00 (daily summary). */
  summaryAt: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A stored zone that is no longer valid falls back to UTC. */
export function userZone(tz: string | null | undefined): string {
  return isValidTimeZone(tz) ? tz : DEFAULT_TZ;
}

function day(y: number, mo: number, d: number, tz: string): LocalDay {
  const start = zonedMidnight(y, mo, d, tz);
  // Normalise an overflowing day (d - 1 = 0) through Date.UTC.
  const n = new Date(Date.UTC(y, mo - 1, d));
  return {
    date: `${n.getUTCFullYear()}-${pad(n.getUTCMonth() + 1)}-${pad(n.getUTCDate())}`,
    start,
    end: zonedMidnight(y, mo, d + 1, tz),
  };
}

export function scheduleClock(now: Date, tz: string): ScheduleClock {
  const w = wallClock(now, tz);
  return {
    tz,
    now,
    today: day(w.y, w.mo, w.d, tz),
    yesterday: day(w.y, w.mo, w.d - 1, tz),
    lookbackStart: zonedMidnight(w.y, w.mo, w.d - OVERDUE_LOOKBACK_DAYS, tz),
    reminderAt: zonedTime(w.y, w.mo, w.d, REMINDER_HOUR, 0, tz),
    summaryAt: zonedTime(w.y, w.mo, w.d, SUMMARY_HOUR, 0, tz),
  };
}

const weekdayFormats = new Map<string, Intl.DateTimeFormat>();
/** "Friday": the weekday of `instant` in `tz`, in English. */
export function weekdayOf(instant: Date, tz: string): string {
  let f = weekdayFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' });
    weekdayFormats.set(tz, f);
  }
  return f.format(instant);
}
