/**
 * R4a / R6a: the one "planned that day" rule, shared by the daily summary
 * notification (NotificationScheduleService) and the dashboard's "Today's
 * wins" (TaskDayService). A task is planned on a local day when it is due in
 * it or was completed in it; the WHERE is one row per task, so a task due and
 * done that day counts once. Done = Complete with `completedAt` in the day.
 *
 * `start` / `end` are SQL placeholders (`$2`, `$3`) bound to the local day's
 * bounds as ISO instants. `completedAt` is timestamptz; `due_date` is a
 * `timestamp` holding UTC wall time, so its bounds are converted.
 */

/** `timestamp` columns hold UTC wall time: compare with a converted bound. */
export const utcWall = (p: string) => `(${p}::timestamptz AT TIME ZONE 'UTC')`;

/** `alias."col"`, or a bare `"col"` when alias is '' (a CTE's own columns). */
const col = (alias: string, name: string) =>
  alias ? `${alias}."${name}"` : `"${name}"`;

/** Complete, and completed in [start, end). */
export function doneInSql(alias: string, start: string, end: string): string {
  return `(${col(alias, 'status')} = 'Complete'
    AND ${col(alias, 'completedAt')} >= ${start}::timestamptz
    AND ${col(alias, 'completedAt')} < ${end}::timestamptz)`;
}

/** Due in [start, end), or done in it. */
export function plannedInSql(
  alias: string,
  start: string,
  end: string,
): string {
  return `((${col(alias, 'due_date')} >= ${utcWall(start)}
      AND ${col(alias, 'due_date')} < ${utcWall(end)})
    OR ${doneInSql(alias, start, end)})`;
}
