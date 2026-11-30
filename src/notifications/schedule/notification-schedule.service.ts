import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { myTasks } from 'src/task/task-scope';
import { TASKS_CHANGED, TasksChangedEvent } from 'src/task/task-events';
import { NotificationsService } from '../notifications.service';
import type { NotificationsEntity } from '../models/notifications.entity';
import { insertScheduled } from './notification-insert';
import {
  ScheduleClock,
  scheduleClock,
  userZone,
  weekdayOf,
} from './notification-clock';
import {
  dailySummaryNotification,
  dedupeKeys,
  dueTodayNotification,
  focusFinishedNotification,
  overdueNotification,
  projectProgressNotification,
  remindersOnNotification,
  ScheduledNotification,
} from './notification-copy';

/** Hourly cron: users active (a refresh token made) in this many days. */
const ACTIVE_DAYS = 30;
const CRON_BATCH = 200;
/** At most this many reminders of one rule per catch-up. */
const MAX_PER_RULE = 50;

/** `timestamp` columns hold UTC wall time: compare with a converted bound. */
const ts = (p: string) => `(${p}::timestamptz AT TIME ZONE 'UTC')`;

/** Live tasks the user is responsible for, outside deleted projects; $1 = user. */
const MINE = `${myTasks('t').replace(/:uid\b/g, '$1')}
  AND t."deletedAt" IS NULL
  AND (t."project_id" IS NULL OR p."deletedAt" IS NULL)`;

interface UserPrefs {
  notifyTaskReminders: boolean;
  notifyFocusFinished: boolean;
  notifyDailySummary: boolean;
  timeZone: string | null;
}

/**
 * R4a: the server-made notifications of boards 10 and 11. Every row has a
 * dedupeKey, so each exists at most once (insertScheduled), whoever runs
 * first: the catch-up on the notifications list (Render's free instance
 * sleeps, so opening the app is the reliable trigger), the hourly cron while
 * the instance is awake, a new focus session, or a task completion.
 * Times are the user's `timeZone` (UTC when unset); a row's createdAt is its
 * scheduled time (09:00 / 08:00 local), not when it was made. Missed days are
 * not back-filled, except the overdue rule (the last 7 days).
 */
@Injectable()
export class NotificationScheduleService {
  private readonly logger = new Logger(NotificationScheduleService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  private async prefs(userId: string): Promise<UserPrefs | null> {
    const rows: UserPrefs[] = await this.dataSource.query(
      `SELECT "notifyTaskReminders", "notifyFocusFinished", "notifyDailySummary", "timeZone"
         FROM "users" WHERE "user_id" = $1 AND "deletedAt" IS NULL`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /** Inserts (deduped) and pushes what is new on the user's stream. */
  private async store(
    userId: string,
    items: ScheduledNotification[],
  ): Promise<NotificationsEntity[]> {
    if (items.length === 0) return [];
    // Oldest first, so ids follow the scheduled times.
    const sorted = [...items].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    const inserted = await insertScheduled(this.dataSource, userId, sorted);
    for (const n of inserted) this.notifications.sendNotification(userId, n);
    return inserted;
  }

  /**
   * Today's reminders and summary for one user, as of `now`. Idempotent:
   * running it twice makes each row once. Returns the rows it made.
   */
  async catchUp(
    userId: string,
    now = new Date(),
  ): Promise<NotificationsEntity[]> {
    const prefs = await this.prefs(userId);
    if (!prefs) return [];
    const clock = scheduleClock(now, userZone(prefs.timeZone));
    const items: ScheduledNotification[] = [];
    if (prefs.notifyTaskReminders) {
      // The first catch-up with reminders on says so (once ever).
      items.push(remindersOnNotification(dedupeKeys.remindersOn, now));
      if (now >= clock.reminderAt) {
        items.push(...(await this.dueToday(userId, clock)));
        items.push(...(await this.overdue(userId, clock)));
      }
    }
    if (prefs.notifyDailySummary && now >= clock.summaryAt) {
      const summary = await this.summary(userId, clock);
      if (summary) items.push(summary);
    }
    return this.store(userId, items);
  }

  /** The list route's catch-up: an error is logged, never fails the list. */
  async catchUpSafely(userId: string): Promise<void> {
    try {
      await this.catchUp(userId);
    } catch (error: any) {
      this.logger.error(`catch-up failed user=${userId}: ${error?.message}`);
    }
  }

  private async dueToday(
    userId: string,
    clock: ScheduleClock,
  ): Promise<ScheduledNotification[]> {
    const rows: {
      task_id: string;
      title: string;
      project_id: string | null;
      project_title: string | null;
      sessions: number;
    }[] = await this.dataSource.query(
      `SELECT t."task_id", t."title", t."project_id", p."title" AS "project_title",
              (SELECT count(*)::int FROM "focus_session_entity" fs
                WHERE fs."task_id" = t."task_id" AND fs."user_id" = $1) AS "sessions"
         FROM "task_instance_entity" t
         LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
        WHERE ${MINE} AND t."status" <> 'Complete'
          AND t."due_date" >= ${ts('$2')} AND t."due_date" < ${ts('$3')}
        ORDER BY t."due_date", t."createdAt" LIMIT ${MAX_PER_RULE}`,
      [userId, clock.today.start.toISOString(), clock.today.end.toISOString()],
    );
    return rows.map((r) =>
      dueTodayNotification(
        {
          taskId: r.task_id,
          title: r.title,
          projectId: r.project_id,
          projectTitle: r.project_title,
          sessions: Number(r.sessions),
        },
        clock.today.date,
        clock.reminderAt,
      ),
    );
  }

  private async overdue(
    userId: string,
    clock: ScheduleClock,
  ): Promise<ScheduledNotification[]> {
    const rows: {
      task_id: string;
      title: string;
      project_id: string | null;
      due_date: Date;
    }[] = await this.dataSource.query(
      `SELECT t."task_id", t."title", t."project_id", t."due_date"
         FROM "task_instance_entity" t
         LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
        WHERE ${MINE} AND t."status" <> 'Complete'
          AND t."due_date" >= ${ts('$2')} AND t."due_date" < ${ts('$3')}
        ORDER BY t."due_date", t."createdAt" LIMIT ${MAX_PER_RULE}`,
      [
        userId,
        clock.lookbackStart.toISOString(),
        clock.today.start.toISOString(),
      ],
    );
    return rows.map((r) => {
      const due = new Date(r.due_date);
      return overdueNotification(
        {
          taskId: r.task_id,
          title: r.title,
          projectId: r.project_id,
          dueWeekday:
            due >= clock.yesterday.start ? null : weekdayOf(due, clock.tz),
        },
        clock.reminderAt,
      );
    });
  }

  /** Yesterday: planned = due or completed yesterday (once); done = completed. */
  private async summary(
    userId: string,
    clock: ScheduleClock,
  ): Promise<ScheduledNotification | null> {
    const rows: {
      planned: number;
      done: number;
      first_open: string | null;
      focus_minutes: number;
    }[] = await this.dataSource.query(
      `WITH planned AS (
         SELECT t."title", t."status", t."completedAt", t."due_date", t."createdAt"
           FROM "task_instance_entity" t
           LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
          WHERE ${MINE}
            AND ((t."due_date" >= ${ts('$2')} AND t."due_date" < ${ts('$3')})
              OR (t."completedAt" >= $2::timestamptz AND t."completedAt" < $3::timestamptz)))
       SELECT (SELECT count(*)::int FROM planned) AS "planned",
              (SELECT count(*)::int FROM planned
                WHERE "completedAt" >= $2::timestamptz AND "completedAt" < $3::timestamptz) AS "done",
              (SELECT "title" FROM planned WHERE "status" <> 'Complete'
                ORDER BY "due_date" ASC NULLS LAST, "createdAt" ASC LIMIT 1) AS "first_open",
              (SELECT COALESCE(sum(fs."minutes"), 0)::int FROM "focus_session_entity" fs
                WHERE fs."user_id" = $1
                  AND fs."ended_at" >= $2::timestamptz AND fs."ended_at" < $3::timestamptz) AS "focus_minutes"`,
      [
        userId,
        clock.yesterday.start.toISOString(),
        clock.yesterday.end.toISOString(),
      ],
    );
    const r = rows[0];
    return dailySummaryNotification(
      {
        planned: Number(r.planned),
        done: Number(r.done),
        focusMinutes: Number(r.focus_minutes),
        firstOpenTitle: r.first_open,
      },
      clock.yesterday.date,
      clock.summaryAt,
    );
  }

  /**
   * Hourly while the instance is awake: users with reminders or the summary
   * on, not deleted, who had a session (a refresh token made) in the last
   * ACTIVE_DAYS days, CRON_BATCH at a time. One user's error never stops
   * the run.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async hourly(now = new Date()): Promise<number> {
    let after = 0;
    let made = 0;
    try {
      for (;;) {
        const users: { id: number; user_id: string }[] =
          await this.dataSource.query(
            `SELECT u."id", u."user_id" FROM "users" u
              WHERE u."deletedAt" IS NULL AND u."id" > $1
                AND (u."notifyTaskReminders" OR u."notifyDailySummary")
                AND EXISTS (SELECT 1 FROM "auth_token_entity" a
                             WHERE a."user_id" = u."user_id"
                               AND a."createdAt" > ${ts('$2')})
              ORDER BY u."id" LIMIT ${CRON_BATCH}`,
            [
              after,
              new Date(now.getTime() - ACTIVE_DAYS * 86_400_000).toISOString(),
            ],
          );
        for (const u of users) {
          try {
            made += (await this.catchUp(u.user_id, now)).length;
          } catch (error: any) {
            this.logger.error(
              `catch-up failed user=${u.user_id}: ${error?.message}`,
            );
          }
        }
        if (users.length < CRON_BATCH) break;
        after = users[users.length - 1].id;
      }
    } catch (error: any) {
      this.logger.error(`hourly notifications failed: ${error?.message}`);
    }
    if (made > 0) this.logger.log(`hourly notifications made ${made}`);
    return made;
  }

  /**
   * A NEW focus session was stored (FocusService; not an idempotent repeat).
   * Never throws: the session is already saved.
   */
  async focusFinished(
    userId: string,
    s: {
      id: string;
      taskId: string | null;
      projectId: string | null;
      endedAt: Date;
    },
  ): Promise<NotificationsEntity[]> {
    try {
      const prefs = await this.prefs(userId);
      if (!prefs?.notifyFocusFinished) return [];
      let taskTitle: string | null = null;
      if (s.taskId) {
        const rows: { title: string }[] = await this.dataSource.query(
          `SELECT "title" FROM "task_instance_entity" WHERE "task_id" = $1`,
          [s.taskId],
        );
        taskTitle = rows[0]?.title ?? null;
      }
      return await this.store(userId, [
        focusFinishedNotification({
          sessionId: s.id,
          taskTitle,
          projectId: s.projectId,
          endedAt: new Date(s.endedAt),
        }),
      ]);
    } catch (error: any) {
      this.logger.error(`focus notification failed: ${error?.message}`);
      return [];
    }
  }

  /**
   * After a task completion in a project: once the project (4+ live tasks)
   * is at least half done, its owner and live members get "past halfway",
   * once per project (the key stays when it drops back under half). Always
   * on: no switch.
   */
  @OnEvent(TASKS_CHANGED)
  async handleTasksChanged(e: TasksChangedEvent): Promise<void> {
    if (!e.completed) return;
    try {
      await this.projectProgress(e.projectId);
    } catch (error: any) {
      this.logger.error(
        `halfway check failed project=${e.projectId}: ${error?.message}`,
      );
    }
  }

  async projectProgress(
    projectId: string,
    now = new Date(),
  ): Promise<NotificationsEntity[]> {
    const rows: {
      title: string | null;
      total: number;
      done: number;
      next_title: string | null;
      recipients: string[] | null;
    }[] = await this.dataSource.query(
      `SELECT p."title",
              count(t."id") FILTER (WHERE t."deletedAt" IS NULL)::int AS "total",
              count(t."id") FILTER (WHERE t."deletedAt" IS NULL
                                      AND t."status" = 'Complete')::int AS "done",
              (SELECT n."title" FROM "task_instance_entity" n
                WHERE n."project_id" = p."project_id" AND n."deletedAt" IS NULL
                  AND n."status" <> 'Complete'
                ORDER BY n."due_date" ASC NULLS LAST, n."createdAt" ASC LIMIT 1) AS "next_title",
              (SELECT array_agg(u."user_id") FROM "users" u
                WHERE u."deletedAt" IS NULL
                  AND (u."user_id" = p."user_id" OR u."user_id" IN
                    (SELECT m."user_id" FROM "project_members" m
                      WHERE m."project_id" = p."project_id"))) AS "recipients"
         FROM "project_entity" p
         LEFT JOIN "task_instance_entity" t ON t."project_id" = p."project_id"
        WHERE p."project_id" = $1 AND p."deletedAt" IS NULL
        GROUP BY p."project_id", p."title", p."user_id"`,
      [projectId],
    );
    const r = rows[0];
    if (!r) return [];
    const item = projectProgressNotification(
      {
        projectId,
        projectTitle: r.title,
        done: Number(r.done),
        total: Number(r.total),
        nextTitle: r.next_title,
      },
      now,
    );
    if (!item) return [];
    const made: NotificationsEntity[] = [];
    for (const userId of r.recipients ?? [])
      made.push(...(await this.store(userId, [item])));
    return made;
  }
}
