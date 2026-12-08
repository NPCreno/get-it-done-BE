import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { dayBounds, localDate } from 'src/common/local-time';
import { myTasks } from './task-scope';
import { doneInSql, plannedInSql } from './planned-day';
import {
  assertNotFuture,
  bestDayOf,
  DayCount,
  localDaySql,
  monthBounds,
  Month,
} from './local-days';
import { zoneFor } from './user-zone';

/** My live tasks (responsible and accessible, not deleted); $1 = user. */
const MINE = `${myTasks('t').replace(/:uid\b/g, '$1')} AND t."deletedAt" IS NULL`;

export interface TodayView {
  /** Today's local date, yyyy-mm-dd. */
  date: string;
  /** Completed today (local), newest first, all of them. */
  doneToday: { task_id: string; title: string; completedAt: string }[];
  doneCount: number;
  /** Due today (local) or completed today, counted once. */
  plannedCount: number;
  /**
   * RD-5a: my tasks due today (local) and not Complete, by due date then
   * title. Overdue tasks from earlier days are not here. `recurring`: the
   * task has a template (tomorrow has its own instance).
   */
  leftToday: LeftTodayTask[];
}

export interface LeftTodayTask {
  task_id: string;
  title: string;
  due_date: string;
  recurring: boolean;
}

export interface MonthView {
  /** yyyy-mm */
  month: string;
  /** Only days with count > 0, ascending. */
  days: DayCount[];
  total: number;
  activeDays: number;
  /** The highest count; on a tie the earliest date. Null when nothing. */
  bestDay: DayCount | null;
}

/**
 * R6a (board 18): "Today's wins" and the month calendar. Local days of
 * `completedAt` in the request's `tz`, else the user's stored zone, else
 * UTC. "Planned" is the daily summary's rule (planned-day.ts).
 */
@Injectable()
export class TaskDayService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The clock (int tests pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  /**
   * One query (plus the stored zone when `tz` is absent). The planned set
   * (planned-day.ts) holds both lists: done today, and (RD-5a) the rest,
   * which can only be there by being due today.
   */
  async today(userId: string, tz?: string): Promise<TodayView> {
    const zone = await zoneFor(this.dataSource.manager, userId, tz);
    const date = localDate(this.now(), zone);
    const { start, end } = dayBounds(date, zone);
    const rows: {
      planned: number;
      done: boolean | null;
      task_id: string | null;
      title: string | null;
      completedAt: Date | null;
      due_date: Date | null;
      recurring: boolean | null;
    }[] = await this.dataSource.query(
      `WITH planned AS (
         SELECT t."task_id", t."title", t."status", t."completedAt",
                t."due_date", t."templateId"
           FROM "task_instance_entity" t
          WHERE ${MINE} AND ${plannedInSql('t', '$2', '$3')}),
       c AS (SELECT count(*)::int AS "planned" FROM planned)
       SELECT c."planned", ${doneInSql('d', '$2', '$3')} AS "done",
              d."task_id", d."title", d."completedAt", d."due_date",
              (d."templateId" IS NOT NULL) AS "recurring"
         FROM c LEFT JOIN planned d
           ON ${doneInSql('d', '$2', '$3')} OR d."status" <> 'Complete'
        ORDER BY 2 DESC NULLS LAST, d."completedAt" DESC NULLS LAST,
                 d."due_date" ASC, d."title" ASC, d."task_id" ASC`,
      [userId, start.toISOString(), end.toISOString()],
    );
    const tasks = rows.filter((r) => r.task_id !== null);
    const doneToday = tasks
      .filter((r) => r.done)
      .map((r) => ({
        task_id: r.task_id!,
        title: r.title ?? '',
        completedAt: new Date(r.completedAt!).toISOString(),
      }));
    const leftToday = tasks
      .filter((r) => !r.done)
      .map((r) => ({
        task_id: r.task_id!,
        title: r.title ?? '',
        due_date: new Date(r.due_date!).toISOString(),
        recurring: r.recurring === true,
      }));
    return {
      date,
      doneToday,
      doneCount: doneToday.length,
      plannedCount: Number(rows[0]?.planned ?? 0),
      leftToday,
    };
  }

  /** One query (plus the stored zone when `tz` is absent). */
  async month(userId: string, month: Month, tz?: string): Promise<MonthView> {
    const zone = await zoneFor(this.dataSource.manager, userId, tz);
    assertNotFuture(month, localDate(this.now(), zone));
    const { start, end } = monthBounds(month.y, month.mo, zone);
    const rows: { date: string; count: number }[] = await this.dataSource.query(
      `SELECT ${localDaySql('t."completedAt"', '$4')} AS "date", count(*)::int AS "count"
         FROM "task_instance_entity" t
        WHERE ${MINE} AND t."status" = 'Complete'
          AND t."completedAt" >= $2::timestamptz AND t."completedAt" < $3::timestamptz
        GROUP BY 1 ORDER BY 1`,
      [userId, start.toISOString(), end.toISOString(), zone],
    );
    const days = rows.map((r) => ({ date: r.date, count: Number(r.count) }));
    return {
      month: month.key,
      days,
      total: days.reduce((sum, d) => sum + d.count, 0),
      activeDays: days.length,
      bestDay: bestDayOf(days),
    };
  }
}
