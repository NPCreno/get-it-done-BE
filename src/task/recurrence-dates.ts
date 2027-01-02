import {
  addDays,
  CalendarDate,
  dayBounds,
  calendarDate,
  localDate,
  localDayEnd,
  parseCalendarDate,
} from 'src/common/local-time';
import type { TaskTemplateEntity } from './models/taskTemplate.entity';
import {
  formatRule,
  mondayFirst,
  parseRule,
  repeatDates,
  RepeatOn,
  RepeatRule,
} from './repeat-rule';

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
 * - FEAT-25: a template with an `rrule` follows that instead, from
 *   `rrule_start`; the old columns are read as the same kind of rule.
 * - Each task is due 23:59 local on its date.
 */
export const WINDOW_DAYS = 31;

export interface RecurrenceRule {
  repeat_every: string;
  repeat_days?: string[] | null;
  start_date: Date;
  end_date?: Date | null;
  rrule?: string | null;
  rrule_start?: string | null;
  count_before?: number;
}

export interface Occurrence {
  /** The local calendar date, `yyyy-mm-dd` (task_instance_entity.occurrenceDate). */
  date: CalendarDate;
  /** 23:59 local on that date, as an instant (due_date). */
  due: Date;
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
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

export interface Schedule {
  rule: RepeatRule;
  start: CalendarDate;
  /** Times of a COUNT rule used up before `start`. */
  used: number;
}

/** The template's rule, whichever columns hold it; null when unreadable. */
export function scheduleOf(t: RecurrenceRule, tz: string): Schedule | null {
  if (t.rrule) {
    const rule = parseRule(t.rrule);
    if (!rule) return null;
    const start = t.rrule_start ?? localDate(t.start_date, tz);
    return { rule, start, used: t.count_before ?? 0 };
  }
  const start = localDate(t.start_date, tz);
  const on = oldRule(t, start);
  if (!on) return null;
  const end: RepeatRule['end'] = t.end_date
    ? { kind: 'until', date: localDate(t.end_date, tz) }
    : { kind: 'never' };
  return { rule: { ...on, interval: 1, end }, start, used: 0 };
}

function oldRule(t: RecurrenceRule, start: CalendarDate): RepeatOn | null {
  switch (t.repeat_every) {
    case 'Day':
      return { freq: 'day' };
    case 'Week': {
      const days = new Set(
        (t.repeat_days ?? []).map((s) => s.trim().toLowerCase()),
      );
      const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((d) =>
        days.has(WEEKDAYS[d].toLowerCase()),
      );
      return weekdays.length > 0 ? { freq: 'week', weekdays } : null;
    }
    case 'Month':
      return { freq: 'month', on: 'day', day: parseCalendarDate(start).d };
    default:
      return null;
  }
}

/**
 * The old columns for a new rule, the nearest they can say: older apps read
 * them. "Every 2 weeks" reads as weekly and a yearly repeat as monthly.
 */
function oldColumns(rule: RepeatRule): {
  repeat_every: 'Day' | 'Week' | 'Month';
  repeat_days: string[] | null;
} {
  if (rule.freq === 'day') return { repeat_every: 'Day', repeat_days: null };
  if (rule.freq === 'week')
    return {
      repeat_every: 'Week',
      repeat_days: mondayFirst(rule.weekdays).map((d) => WEEKDAYS[d]),
    };
  return { repeat_every: 'Month', repeat_days: null };
}

export type ScheduleColumns = Pick<
  TaskTemplateEntity,
  | 'rrule'
  | 'rrule_start'
  | 'count_before'
  | 'repeat_every'
  | 'repeat_days'
  | 'start_date'
  | 'end_date'
>;

/** The template columns that store a schedule. */
export function scheduleColumns(s: Schedule, tz: string): ScheduleColumns {
  const { end } = s.rule;
  const old = oldColumns(s.rule);
  // Both columns are nullable; the entity's types don't say so.
  const until =
    end.kind === 'until' ? dayBounds(end.date, tz).start : (null as never);
  return {
    rrule: formatRule(s.rule),
    rrule_start: s.start,
    count_before: s.used,
    start_date: dayBounds(s.start, tz).start,
    end_date: until,
    repeat_every: old.repeat_every,
    repeat_days: old.repeat_days ?? (null as never),
  };
}

export function occurrenceDates(
  rule: RecurrenceRule,
  now: Date,
  tz: string,
): CalendarDate[] {
  const s = scheduleOf(rule, tz);
  if (!s) return [];
  const from = localDate(now, tz);
  return repeatDates(s.rule, s.start, {
    from,
    to: addDays(from, WINDOW_DAYS - 1),
    used: s.used,
  });
}

/**
 * FEAT-25: the first date after the window, leaving out `skip` (dates the user
 * removed). A yearly task, or one every few months, has no date in most
 * windows; it still needs its next copy, or its row would disappear.
 */
export function nextBeyondWindow(
  rule: RecurrenceRule,
  now: Date,
  tz: string,
  skip: ReadonlySet<CalendarDate>,
): CalendarDate | null {
  const s = scheduleOf(rule, tz);
  if (!s) return null;
  const dates = repeatDates(s.rule, s.start, {
    from: addDays(localDate(now, tz), WINDOW_DAYS),
    limit: skip.size + 1,
    used: s.used,
  });
  return dates.find((d) => !skip.has(d)) ?? null;
}

/** 23:59 local on each date. */
export const dueOn = (dates: CalendarDate[], tz: string): Occurrence[] =>
  dates.map((date) => ({ date, due: localDayEnd(date, tz) }));

export function occurrences(
  rule: RecurrenceRule,
  now: Date,
  tz: string,
): Occurrence[] {
  return dueOn(occurrenceDates(rule, now, tz), tz);
}

/** Times of a COUNT rule used so far, given the dates of the done copies. */
export const countedOf = (s: Schedule, done: CalendarDate[]) =>
  s.used + done.filter((d) => d >= s.start).length;
