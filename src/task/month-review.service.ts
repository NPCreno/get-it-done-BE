import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { localDate } from 'src/common/local-time';
import {
  awardKeyType,
  LabelledAward,
  labelAwards,
} from 'src/notifications/award-label';
import { myTasks } from './task-scope';
import { MonthView, TaskDayService } from './task-day.service';
import {
  assertNotFuture,
  longestRun,
  Month,
  monthBounds,
  previousMonth,
  reviewDays,
} from './local-days';
import { zoneFor } from './user-zone';

/** My live tasks (responsible and accessible, not deleted); $1 = user. */
const MINE = `${myTasks('t').replace(/:uid\b/g, '$1')} AND t."deletedAt" IS NULL`;

export interface ReviewProject {
  /** null: tasks without a project. */
  project_id: string | null;
  /** The project's title (a deleted project keeps it); null without one. */
  name: string | null;
  count: number;
}

export interface MonthReview extends MonthView {
  /** The days in the month; for the current month the days so far. */
  daysInMonth: number;
  /** Longest run of consecutive active days inside the month. */
  longestRun: number;
  previous: { month: string; total: number };
  /** Highest count first, the no-project row last. */
  projects: ReviewProject[];
  /** Awards earned in the month (local), oldest first, one per label. */
  awards: LabelledAward[];
}

/**
 * RD-5a (board 19): "Month in review". The month's days, totals and best
 * day are R6a's month query (TaskDayService.month); the previous month's
 * total is the same query. Then per-project counts and the awards. Local
 * month of `completedAt` / `created_at` in `tz`, else the stored zone,
 * else UTC; the clock is TaskDayService.now.
 */
@Injectable()
export class MonthReviewService {
  private readonly logger = new Logger(MonthReviewService.name);
  private readonly warned = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly day: TaskDayService,
  ) {}

  /** Four queries (plus the stored zone when `tz` is absent). */
  async month(userId: string, month: Month, tz?: string): Promise<MonthReview> {
    const zone = await zoneFor(this.dataSource.manager, userId, tz);
    const today = localDate(this.day.now(), zone);
    assertNotFuture(month, today);
    const prev = previousMonth(month);
    const { start, end } = monthBounds(month.y, month.mo, zone);
    const [view, before, projects, awards] = await Promise.all([
      this.day.month(userId, month, zone),
      this.day.month(userId, prev, zone),
      this.projects(userId, start, end),
      this.awards(userId, start, end),
    ]);
    return {
      month: view.month,
      daysInMonth: reviewDays(month, today),
      days: view.days,
      total: view.total,
      activeDays: view.activeDays,
      bestDay: view.bestDay,
      longestRun: longestRun(view.days.map((d) => d.date)),
      previous: { month: prev.key, total: before.total },
      projects,
      awards,
    };
  }

  /** Completions in [start, end) by project; a deleted project keeps its title. */
  private async projects(
    userId: string,
    start: Date,
    end: Date,
  ): Promise<ReviewProject[]> {
    const rows: ReviewProject[] = await this.dataSource.query(
      `SELECT t."project_id", p."title" AS "name", count(*)::int AS "count"
         FROM "task_instance_entity" t
         LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
        WHERE ${MINE} AND t."status" = 'Complete'
          AND t."completedAt" >= $2::timestamptz AND t."completedAt" < $3::timestamptz
        GROUP BY t."project_id", p."title"
        ORDER BY (t."project_id" IS NULL), 3 DESC, p."title" ASC NULLS LAST,
                 t."project_id" ASC`,
      [userId, start.toISOString(), end.toISOString()],
    );
    return rows.map((r) => ({
      project_id: r.project_id,
      name: r.name,
      count: Number(r.count),
    }));
  }

  /** user_awards created in [start, end), oldest first, labelled. */
  private async awards(
    userId: string,
    start: Date,
    end: Date,
  ): Promise<LabelledAward[]> {
    const rows: { award_key: string; created_at: Date }[] =
      await this.dataSource.query(
        `SELECT "award_key", "created_at" FROM "user_awards"
          WHERE "user_id" = $1
            AND "created_at" >= $2::timestamptz AND "created_at" < $3::timestamptz
          ORDER BY "created_at" ASC, "award_key" ASC`,
        [userId, start.toISOString(), end.toISOString()],
      );
    return labelAwards(
      rows.map((r) => ({
        key: r.award_key,
        earnedAt: new Date(r.created_at).toISOString(),
      })),
      (key) => this.warnOnce(awardKeyType(key)),
    );
  }

  /** Once per key type per process; never the whole key. */
  private warnOnce(type: string) {
    if (this.warned.has(type)) return;
    this.warned.add(type);
    this.logger.warn(`month review: no label for award type "${type}"`);
  }
}
