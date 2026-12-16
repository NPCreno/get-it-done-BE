import { addDays, CalendarDate } from 'src/common/local-time';

/**
 * BUG-10: a recurring task shows once per series on the project page and
 * Boards (direction B, "Own section"). These are the pure rules; the SQL is
 * in `TaskSeriesService`.
 */

/** How many days back a missed copy still shows. Older ones are not listed. */
export const MISSED_DAYS = 7;

/** One live occurrence of a live template, with its local calendar date. */
export interface Occurrence {
  task_id: string;
  template: number;
  status: 'Pending' | 'Complete' | 'Overdue';
  date: CalendarDate;
}

export interface MissedDay {
  task_id: string;
  date: CalendarDate;
}

/** What the list shows for one series. */
export interface SeriesPick {
  template: number;
  /** The copy shown: today's, else the next open one, else the latest missed. */
  task_id: string;
  occurrence_date: CalendarDate;
  due_today: boolean;
  done_today: boolean;
  /** The first copy after today (any status), or null. */
  next_date: CalendarDate | null;
  /** Open copies of the last MISSED_DAYS days, oldest first. */
  missed: MissedDay[];
}

const isOpen = (o: Occurrence) => o.status !== 'Complete';

/**
 * Picks one row per template. `today` is the viewer's local date. A series
 * with nothing today, nothing ahead and nothing missed shows no row.
 */
export function pickSeries(
  occurrences: Occurrence[],
  today: CalendarDate,
): SeriesPick[] {
  const oldest = addDays(today, -MISSED_DAYS);
  const byTemplate = new Map<number, Occurrence[]>();
  for (const o of occurrences) {
    const list = byTemplate.get(o.template) ?? [];
    list.push(o);
    byTemplate.set(o.template, list);
  }
  const out: SeriesPick[] = [];
  for (const [template, list] of byTemplate) {
    list.sort((a, b) =>
      a.date < b.date
        ? -1
        : a.date > b.date
          ? 1
          : a.task_id < b.task_id
            ? -1
            : 1,
    );
    const todays = list.find((o) => o.date === today);
    const ahead = list.filter((o) => o.date > today);
    const missed = list
      .filter((o) => o.date < today && o.date >= oldest && isOpen(o))
      .map((o) => ({ task_id: o.task_id, date: o.date }));
    const anchor =
      todays ??
      ahead.find(isOpen) ??
      (missed.length > 0
        ? list.find((o) => o.task_id === missed[missed.length - 1].task_id)
        : undefined);
    if (!anchor) continue;
    out.push({
      template,
      task_id: anchor.task_id,
      occurrence_date: anchor.date,
      due_today: anchor.date === today,
      done_today: anchor.date === today && anchor.status === 'Complete',
      next_date: ahead[0]?.date ?? null,
      missed,
    });
  }
  return out.sort(compareSeries);
}

/**
 * The section's order (ignores the board's Sort): due today and open, then
 * done today, then not due today by date.
 */
export function compareSeries(a: SeriesPick, b: SeriesPick): number {
  const rank = (s: SeriesPick) => (!s.due_today ? 2 : s.done_today ? 1 : 0);
  const r = rank(a) - rank(b);
  if (r !== 0) return r;
  if (a.occurrence_date !== b.occurrence_date)
    return a.occurrence_date < b.occurrence_date ? -1 : 1;
  return a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0;
}
