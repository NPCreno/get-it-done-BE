import type { NotificationType } from '../models/notifications.entity';

/**
 * R4a: the server-made notifications, their copy, link and dedupe key. Pure
 * (unit tested); NotificationScheduleService decides when, insertScheduled
 * stores them at most once per (user, dedupeKey).
 */
export interface ScheduledNotification {
  type: NotificationType;
  title: string;
  message: string;
  /** The link the FE opens (`/projects/{id}`, `/dashboard`, `/profileSettings`). */
  actionTarget: string;
  dedupeKey: string;
  /** The scheduled time (09:00 / 08:00 local as UTC), not the insert time. */
  createdAt: Date;
  metadata?: Record<string, string | number | null>;
}

export const DASHBOARD_LINK = '/dashboard';
export const SETTINGS_LINK = '/profileSettings';
export const projectLink = (projectId: string | null | undefined): string =>
  projectId ? `/projects/${projectId}` : DASHBOARD_LINK;

/** Dedupe keys (notifications.dedupeKey, varchar(120)). */
export const dedupeKeys = {
  due: (taskId: string, date: string) => `due:${taskId}:${date}`,
  overdue: (taskId: string) => `overdue:${taskId}`,
  summary: (date: string) => `summary:${date}`,
  focus: (sessionId: string) => `focus:${sessionId}`,
  halfway: (projectId: string) => `halfway:${projectId}`,
  remindersOn: 'info:reminders-on',
  /** Reminders switched back on: once a (local) day. */
  remindersOnAgain: (date: string) => `info:reminders-on:${date}`,
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** " 2 focus sessions so far." / " 1 focus session so far." / "" */
function sessionsSoFar(n: number): string {
  return n > 0
    ? ` ${plural(n, 'focus session', 'focus sessions')} so far.`
    : '';
}

export interface DueTask {
  taskId: string;
  title: string;
  projectId: string | null;
  projectTitle: string | null;
  /** The viewer's focus sessions on this task. */
  sessions: number;
}

/** "{title} is due today" at 09:00 local. */
export function dueTodayNotification(
  t: DueTask,
  date: string,
  at: Date,
): ScheduledNotification {
  const where = t.projectId
    ? `In ${t.projectTitle?.trim() || 'your project'}.`
    : 'Due today.';
  return {
    type: 'taskDue',
    title: `${t.title} is due today`,
    message: `${where}${sessionsSoFar(t.sessions)}`,
    actionTarget: projectLink(t.projectId),
    dedupeKey: dedupeKeys.due(t.taskId, date),
    createdAt: at,
    metadata: { taskId: t.taskId, projectId: t.projectId },
  };
}

export interface OverdueTask {
  taskId: string;
  title: string;
  projectId: string | null;
  /** "Friday", or null when it was due yesterday. */
  dueWeekday: string | null;
}

/** "{title} was due Friday" / "was due yesterday", at 09:00 local. */
export function overdueNotification(
  t: OverdueTask,
  at: Date,
): ScheduledNotification {
  return {
    type: 'taskDue',
    title: `${t.title} was due ${t.dueWeekday ?? 'yesterday'}`,
    message: 'Give it a new day, or leave it where it is.',
    actionTarget: projectLink(t.projectId),
    dedupeKey: dedupeKeys.overdue(t.taskId),
    createdAt: at,
    metadata: { taskId: t.taskId, projectId: t.projectId },
  };
}

/** "1 h 05 min", or "25 min" under an hour. */
export function formatFocus(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

export interface DaySummary {
  /** Due yesterday or completed yesterday (local), counted once. */
  planned: number;
  /** Completed yesterday (completedAt). */
  done: number;
  /** The viewer's focus minutes that ended yesterday. */
  focusMinutes: number;
  /** The first planned task still open, or null. */
  firstOpenTitle: string | null;
}

/** "Yesterday's summary" at 08:00 local; null when nothing was planned or done. */
export function dailySummaryNotification(
  s: DaySummary,
  yesterday: string,
  at: Date,
): ScheduledNotification | null {
  if (s.planned <= 0 && s.done <= 0) return null;
  const focus =
    s.focusMinutes > 0 ? ` and ${formatFocus(s.focusMinutes)} focused` : '';
  const rest = s.firstOpenTitle
    ? ` ${s.firstOpenTitle} is still open.`
    : ' Everything you planned is done.';
  return {
    type: 'dailySummary',
    title: "Yesterday's summary",
    message: `${s.done} of ${s.planned} done${focus}.${rest}`,
    actionTarget: DASHBOARD_LINK,
    dedupeKey: dedupeKeys.summary(yesterday),
    createdAt: at,
  };
}

export interface FinishedSession {
  sessionId: string;
  taskTitle: string | null;
  projectId: string | null;
  endedAt: Date;
}

/** "Focus session finished", stamped when the timer rang (endedAt). */
export function focusFinishedNotification(
  f: FinishedSession,
): ScheduledNotification {
  const next = 'Take five, then pick the next task.';
  return {
    type: 'focusFinished',
    title: 'Focus session finished',
    message: f.taskTitle ? `${f.taskTitle}. ${next}` : next,
    actionTarget: projectLink(f.projectId),
    dedupeKey: dedupeKeys.focus(f.sessionId),
    createdAt: f.endedAt,
    metadata: { sessionId: f.sessionId, projectId: f.projectId },
  };
}

export interface ProjectProgress {
  projectId: string;
  projectTitle: string | null;
  done: number;
  total: number;
  nextTitle: string | null;
}

/** Fires when done * 2 >= total, for a project with at least this many tasks. */
export const HALFWAY_MIN_TASKS = 4;

export function isPastHalfway(done: number, total: number): boolean {
  return total >= HALFWAY_MIN_TASKS && done * 2 >= total;
}

/** "{project} is past halfway"; null when the project is not there yet. */
export function projectProgressNotification(
  p: ProjectProgress,
  at: Date,
): ScheduledNotification | null {
  if (!isPastHalfway(p.done, p.total)) return null;
  const next = p.nextTitle ? ` Next up: ${p.nextTitle}.` : '';
  return {
    type: 'projectProgress',
    title: `${p.projectTitle?.trim() || 'Your project'} is past halfway`,
    message: `${p.done} of ${p.total} tasks done.${next}`,
    actionTarget: projectLink(p.projectId),
    dedupeKey: dedupeKeys.halfway(p.projectId),
    createdAt: at,
    metadata: { projectId: p.projectId },
  };
}

/** "Reminders are on". `dedupeKey` is remindersOn or remindersOnAgain(date). */
export function remindersOnNotification(
  dedupeKey: string,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'Reminders are on',
    message:
      "You'll get a nudge at 09:00 about tasks due that day. You can change this in Settings.",
    actionTarget: SETTINGS_LINK,
    dedupeKey,
    createdAt: at,
  };
}
