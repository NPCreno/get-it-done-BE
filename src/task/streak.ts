import * as rulesJson from 'src/notifications/notification.rules.json';
import { CalendarDate, parseCalendarDate } from 'src/common/local-time';

export interface StreakInfo {
  /** Consecutive local days with a completion, ending today or yesterday. */
  count: number;
  /** Local date (yyyy-mm-dd) of the run's first day; null when count is 0. */
  start: string | null;
  /** R6a: the longest run of consecutive days ever (>= count). */
  longest: number;
}

const DAY = 86_400_000;
const dayNumber = (date: CalendarDate) => {
  const { y, mo, d } = parseCalendarDate(date);
  return Date.UTC(y, mo - 1, d) / DAY;
};
const fromDayNumber = (n: number): CalendarDate =>
  new Date(n * DAY).toISOString().slice(0, 10);

/**
 * Pure streak walk over the local dates with a completion (R6a: local days
 * of `completedAt`). The run ends today when today has a completion, else
 * yesterday; a run that ended before yesterday is 0. `start` identifies the
 * run (award keys use it), so it is stable for the whole run. `longest` is
 * the longest run in `completedDates` up to today. Dates after today are
 * ignored.
 */
export function computeStreak(
  completedDates: Set<CalendarDate>,
  today: CalendarDate,
): StreakInfo {
  const t = dayNumber(today);
  const days = new Set<number>();
  for (const d of completedDates) {
    const n = dayNumber(d);
    if (n <= t) days.add(n);
  }

  const end = days.has(t) ? t : t - 1;
  let count = 0;
  while (days.has(end - count)) count++;
  const start = count > 0 ? fromDayNumber(end - count + 1) : null;

  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const n of [...days].sort((a, b) => a - b)) {
    run = prev !== null && n === prev + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = n;
  }
  return { count, start, longest: Math.max(longest, count) };
}

interface RuleLike {
  type?: string;
  condition?: { equals?: number; every?: number };
}

/** The streak thresholds (`equals`) of notification.rules.json, ascending. */
export const STREAK_MILESTONES: number[] = [
  ...new Set(
    (rulesJson.notifTypes as Record<string, RuleLike[]>[])
      .flatMap((t) => Object.values(t).flat())
      .filter(
        (r) => r.type === 'streak' && typeof r.condition?.equals === 'number',
      )
      .map((r) => r.condition!.equals!),
  ),
].sort((a, b) => a - b);

/** The next streak threshold above `count`, or null after the last one. */
export function nextMilestone(
  count: number,
  milestones: number[] = STREAK_MILESTONES,
): number | null {
  return milestones.find((m) => m > count) ?? null;
}

/** R6a: the run is the longest yet (never true for a 0 streak). */
export function isLongestRun(s: Pick<StreakInfo, 'count' | 'longest'>) {
  return s.count > 0 && s.count >= s.longest;
}
