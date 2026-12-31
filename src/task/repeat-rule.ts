/**
 * FEAT-25: how a repeating task repeats. Pure calendar maths on local
 * `yyyy-mm-dd` dates: no clock, no time zone, no imports.
 *
 * KEEP IN STEP: the same file lives in get-it-done-BE `src/task/repeat-rule.ts`
 * and get-it-done-FE `src/lib/repeatRule.ts`, so the dates the dialog previews
 * are the dates the server makes. Both repos run the same `repeat-rule.cases.json`.
 *
 * A rule is stored and sent as an iCal RRULE. Only the shapes `formatRule`
 * writes are read back. Dates a month doesn't have fall on its last day, which
 * plain RRULE would skip: "the 31st" is BYMONTHDAY=28,29,30,31;BYSETPOS=-1.
 * UNTIL is a local date. COUNT is how many times in all.
 */
export type RepeatEnd =
  | { kind: 'never' }
  | { kind: 'until'; date: string }
  | { kind: 'count'; count: number };

/** 0 = Sunday ... 6 = Saturday. */
export type RepeatOn =
  | { freq: 'day' }
  | { freq: 'week'; weekdays: number[] }
  | { freq: 'month'; on: 'day'; day: number }
  | { freq: 'month'; on: 'nth'; nth: number; weekday: number }
  | { freq: 'month'; on: 'last' }
  | { freq: 'year'; month: number; day: number };

export type RepeatRule = RepeatOn & { interval: number; end: RepeatEnd };

export const MAX_INTERVAL = 99;
export const MAX_COUNT = 99;

const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const DAY_MS = 86_400_000;

// ------------------------------------------------------------ calendar days

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Days since 1970-01-01 of a calendar date (month 1-12, days may overflow). */
const serial = (y: number, mo: number, d: number) =>
  Math.round(Date.UTC(y, mo - 1, d) / DAY_MS);

function partsOf(date: string): { y: number; mo: number; d: number } {
  const [y, mo, d] = date.split('-').map(Number);
  return { y, mo, d };
}

function serialOf(date: string): number {
  const { y, mo, d } = partsOf(date);
  return serial(y, mo, d);
}

function dateOf(n: number): string {
  const at = new Date(n * DAY_MS);
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** 1970-01-01 was a Thursday. */
const weekdayOfSerial = (n: number) => (((n + 4) % 7) + 7) % 7;
const daysIn = (y: number, mo: number) =>
  new Date(Date.UTC(y, mo, 0)).getUTCDate();

/** A real calendar date, `yyyy-mm-dd`. */
export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  return Number(v.slice(0, 4)) >= 1970 && dateOf(serialOf(v)) === v;
}

/** The weekday of a date, 0 = Sunday. */
export const weekdayOfDate = (date: string) => weekdayOfSerial(serialOf(date));

/** The longest a month can be: February 29. */
export const longestMonth = (mo: number) => daysIn(2028, mo);

// ------------------------------------------------------------------- RRULE

const int = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** The rule can be saved: every number in range, at least one weekday. */
export function isValidRule(r: RepeatRule): boolean {
  if (!int(r.interval, 1, MAX_INTERVAL)) return false;
  if (r.end.kind === 'count' && !int(r.end.count, 1, MAX_COUNT)) return false;
  if (r.end.kind === 'until' && !isCalendarDate(r.end.date)) return false;
  switch (r.freq) {
    case 'day':
      return true;
    case 'week':
      return (
        r.weekdays.length > 0 &&
        r.weekdays.every((d) => int(d, 0, 6)) &&
        new Set(r.weekdays).size === r.weekdays.length
      );
    case 'month':
      if (r.on === 'last') return true;
      if (r.on === 'day') return int(r.day, 1, 31);
      return (r.nth === -1 || int(r.nth, 1, 4)) && int(r.weekday, 0, 6);
    case 'year':
      return int(r.month, 1, 12) && int(r.day, 1, longestMonth(r.month));
  }
}

/** Monday first, as the week is read. */
export const mondayFirst = (days: readonly number[]) =>
  [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));

/** "the 31st" as days 28 to 31, the last one a month has. */
function monthDay(day: number): string {
  if (day <= 28) return `BYMONTHDAY=${day}`;
  const days = [28, 29, 30, 31].filter((d) => d <= day);
  return `BYMONTHDAY=${days.join(',')};BYSETPOS=-1`;
}

export function formatRule(r: RepeatRule): string {
  const freq = {
    day: 'DAILY',
    week: 'WEEKLY',
    month: 'MONTHLY',
    year: 'YEARLY',
  };
  const out = [`FREQ=${freq[r.freq]}`];
  if (r.interval > 1) out.push(`INTERVAL=${r.interval}`);
  if (r.freq === 'week')
    out.push(
      `BYDAY=${mondayFirst(r.weekdays)
        .map((d) => CODES[d])
        .join(',')}`,
    );
  if (r.freq === 'month') {
    if (r.on === 'last') out.push('BYMONTHDAY=-1');
    else if (r.on === 'day') out.push(monthDay(r.day));
    else out.push(`BYDAY=${r.nth}${CODES[r.weekday]}`);
  }
  if (r.freq === 'year') out.push(`BYMONTH=${r.month}`, monthDay(r.day));
  if (r.end.kind === 'count') out.push(`COUNT=${r.end.count}`);
  if (r.end.kind === 'until') out.push(`UNTIL=${r.end.date.replace(/-/g, '')}`);
  return out.join(';');
}

function readOn(p: Map<string, string>): RepeatOn | null {
  const list = p.get('BYMONTHDAY')?.split(',').map(Number);
  const day = list?.[list.length - 1] ?? NaN;
  switch (p.get('FREQ')) {
    case 'DAILY':
      return { freq: 'day' };
    case 'WEEKLY':
      return {
        freq: 'week',
        weekdays: (p.get('BYDAY') ?? '')
          .split(',')
          .map((c) => CODES.indexOf(c)),
      };
    case 'MONTHLY': {
      const nth = /^(-1|[1-4])([A-Z]{2})$/.exec(p.get('BYDAY') ?? '');
      if (nth)
        return {
          freq: 'month',
          on: 'nth',
          nth: Number(nth[1]),
          weekday: CODES.indexOf(nth[2]),
        };
      if (day === -1) return { freq: 'month', on: 'last' };
      return { freq: 'month', on: 'day', day };
    }
    case 'YEARLY':
      return { freq: 'year', month: Number(p.get('BYMONTH')), day };
    default:
      return null;
  }
}

/** The rule, or null for anything `formatRule` would not have written. */
export function parseRule(text: unknown): RepeatRule | null {
  if (typeof text !== 'string' || text.length > 200) return null;
  const p = new Map<string, string>();
  for (const part of text.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) return null;
    p.set(part.slice(0, at), part.slice(at + 1));
  }
  const on = readOn(p);
  if (!on) return null;
  const until = /^(\d{4})(\d{2})(\d{2})$/.exec(p.get('UNTIL') ?? '');
  const end: RepeatEnd = until
    ? { kind: 'until', date: `${until[1]}-${until[2]}-${until[3]}` }
    : p.has('COUNT')
      ? { kind: 'count', count: Number(p.get('COUNT')) }
      : { kind: 'never' };
  const rule: RepeatRule = {
    ...on,
    interval: Number(p.get('INTERVAL') ?? 1),
    end,
  };
  // Written back the same way, so an unknown or doubled part is refused.
  return isValidRule(rule) && formatRule(rule) === text ? rule : null;
}

// ------------------------------------------------------------------- dates

function nthWeekday(y: number, mo: number, nth: number, weekday: number) {
  if (nth === -1) {
    const last = serial(y, mo, daysIn(y, mo));
    return last - ((weekdayOfSerial(last) - weekday + 7) % 7);
  }
  const first = serial(y, mo, 1);
  return first + ((weekday - weekdayOfSerial(first) + 7) % 7) + (nth - 1) * 7;
}

/** The dates of the k-th period (day, week, month or year) after the start's. */
function period(r: RepeatRule, start: string, k: number): number[] {
  const n = serialOf(start);
  const { y, mo } = partsOf(start);
  const step = k * r.interval;
  switch (r.freq) {
    case 'day':
      return [n + step];
    case 'week': {
      const monday = n - ((weekdayOfSerial(n) + 6) % 7);
      return mondayFirst(r.weekdays).map(
        (d) => monday + step * 7 + ((d + 6) % 7),
      );
    }
    case 'month': {
      const at = y * 12 + (mo - 1) + step;
      const yy = Math.floor(at / 12);
      const mm = (at % 12) + 1;
      if (r.on === 'nth') return [nthWeekday(yy, mm, r.nth, r.weekday)];
      const last = daysIn(yy, mm);
      return [serial(yy, mm, r.on === 'last' ? last : Math.min(r.day, last))];
    }
    case 'year': {
      const last = daysIn(y + step, r.month);
      return [serial(y + step, r.month, Math.min(r.day, last))];
    }
  }
}

/** The first period that can hold a date on or after `from`. */
function firstPeriod(r: RepeatRule, start: string, from: string): number {
  const a = partsOf(start);
  const b = partsOf(from);
  const days = serialOf(from) - serialOf(start);
  const units = {
    day: days,
    week: Math.floor(days / 7),
    month: (b.y - a.y) * 12 + b.mo - a.mo,
    year: b.y - a.y,
  }[r.freq];
  return Math.max(0, Math.floor(units / r.interval) - 1);
}

export interface RepeatQuery {
  /** Only dates on or after this one (and never before the start). */
  from?: string;
  /** Only dates up to this one. */
  to?: string;
  limit?: number;
  /** Times already used up from a "COUNT" rule before `start`. */
  used?: number;
}

/** The dates the rule falls on from `start`, soonest first. */
export function repeatDates(
  r: RepeatRule,
  start: string,
  { from = start, to, limit = Infinity, used = 0 }: RepeatQuery,
): string[] {
  if (to === undefined && limit === Infinity) throw new Error('unbounded');
  const out: string[] = [];
  if (!isValidRule(r) || limit <= 0) return out;
  const startN = serialOf(start);
  const fromN = Math.max(startN, serialOf(from));
  const untilN = r.end.kind === 'until' ? serialOf(r.end.date) : Infinity;
  const lastN = Math.min(untilN, to === undefined ? Infinity : serialOf(to));
  // A counted rule is walked from its start; it has at most 99 dates.
  const counted = r.end.kind === 'count';
  let left = r.end.kind === 'count' ? r.end.count - used : Infinity;
  for (let k = counted ? 0 : firstPeriod(r, start, dateOf(fromN)); ; k++) {
    for (const n of period(r, start, k)) {
      if (n < startN) continue;
      if (n > lastN || left <= 0) return out;
      left--;
      if (n < fromN) continue;
      out.push(dateOf(n));
      if (out.length >= limit) return out;
    }
  }
}
