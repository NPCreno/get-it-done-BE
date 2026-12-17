import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { UserEntity } from 'src/user/models/user.entity';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import { IDashboardData } from './interfaces/dashboardData';
import { TaskCompletionTrend } from './interfaces/taskCompletionTrend';
import { TaskDistribution } from './interfaces/taskDistribution';
import { CalendarHeatmap } from './interfaces/calendarHeatmap';
import { myTasks } from './task-scope';
import {
  addDays,
  calendarDate,
  dayBounds,
  userZone,
  weekdayShort,
} from 'src/common/local-time';
import {
  daysInMonth,
  localDaySql,
  monthBounds,
  toLocalDate,
} from './local-days';

/**
 * FEAT-09a (D2): every count is over "my tasks", the tasks I'm responsible for
 * (COALESCE(assignee_id, user_id) = me) that I may still see (`myTasks`).
 * R6a: completion time is `completedAt` (never `updatedAt`), in local days:
 * the request's `tz`, else the user's stored zone, else UTC. The dashboard
 * counts read no completion time.
 */
@Injectable()
export class TaskStatsService {
  constructor(
    @InjectRepository(TaskInstanceEntity)
    private readonly taskInstanceRepository: Repository<TaskInstanceEntity>,
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
    @InjectRepository(ProjectEntity)
    private readonly projectsRepository: Repository<ProjectEntity>,
  ) {}

  /** One COUNT query. Soft-deleted tasks are excluded by the query builder. */
  async countCompletedTasks(user_id: string): Promise<number> {
    return this.taskInstanceRepository
      .createQueryBuilder('t')
      .where(myTasks('t'), { uid: user_id })
      .andWhere('"t"."status" = :status', { status: 'Complete' })
      .getCount();
  }

  async getDashboardData(
    user_id: string,
    startDate?: string,
    endDate?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: IDashboardData;
    error?: string;
  }> {
    try {
      const user = await this.usersRepository.findOne({ where: { user_id } });
      if (!user) {
        throw new NotFoundException(`User with ID ${user_id} not found`);
      }

      const allProjects = await this.projectsRepository.count({
        where: { user_id },
      });

      // Same window as before: no due date, inside [start, end], or overdue.
      let window = 't.due_date IS NULL';
      const params: Record<string, unknown> = { uid: user_id };
      if (startDate && endDate) {
        window =
          '(t.due_date IS NULL OR t.due_date BETWEEN :start AND :end OR t.due_date < :start)';
        params.start = new Date(startDate);
        params.end = new Date(endDate);
      }
      const counts = await this.taskInstanceRepository
        .createQueryBuilder('t')
        .select(`count(*) FILTER (WHERE ${window})`, 'all_tasks')
        .addSelect(
          `count(*) FILTER (WHERE ${window} AND t.status = 'Pending')`,
          'pending_tasks',
        )
        .addSelect(
          `count(*) FILTER (WHERE t.status = 'Complete')`,
          'complete_tasks',
        )
        .where(myTasks('t'))
        .setParameters(params)
        .getRawOne<{
          all_tasks: string;
          pending_tasks: string;
          complete_tasks: string;
        }>();

      return {
        status: 'success',
        message: 'Dashboard data fetched successfully',
        data: {
          all_tasks: Number(counts?.all_tasks ?? 0),
          pending_tasks: Number(counts?.pending_tasks ?? 0),
          complete_tasks: Number(counts?.complete_tasks ?? 0),
          all_projects: allProjects,
        },
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch dashboard data',
        error: error.message || error,
      };
    }
  }

  /** The user (not deleted) with the stored zone; null when missing. */
  private userWithZone(user_id: string) {
    return this.usersRepository.findOne({
      where: { user_id },
      select: { id: true, user_id: true, timeZone: true },
    });
  }

  /**
   * R6a: my completions per local day (`completedAt` in `tz`, else the
   * stored zone, else UTC), grouped in SQL, over [start, end).
   */
  private async completionsByDay(
    user_id: string,
    tz: string,
    start: Date,
    end: Date,
  ): Promise<Map<string, number>> {
    const rows = await this.taskInstanceRepository
      .createQueryBuilder('t')
      .select(localDaySql('"t"."completedAt"', ':tz'), 'day_key')
      .addSelect('count(*)::int', 'n')
      .where(myTasks('t'), { uid: user_id })
      .andWhere(`t.status = 'Complete'`)
      .andWhere('t.completedAt >= :start AND t.completedAt < :end', {
        start,
        end,
      })
      .setParameter('tz', tz)
      .groupBy('day_key')
      .getRawMany<{ day_key: string; n: number }>();
    return new Map(rows.map((r) => [r.day_key, Number(r.n)]));
  }

  /**
   * startDate / endDate: a `yyyy-mm-dd` is that local date, an instant the
   * local date it falls on. Both days inclusive, one point per day.
   */
  async getTaskCompletionTrend(
    user_id: string,
    startDate: string,
    endDate: string,
    tz?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskCompletionTrend[];
    error?: string;
  }> {
    try {
      const user = await this.userWithZone(user_id);
      if (!user) {
        throw new NotFoundException(`User with ID ${user_id} not found`);
      }
      const zone = tz ?? userZone(user.timeZone);
      const first = toLocalDate(startDate, zone);
      const last = toLocalDate(endDate, zone);
      const counts = await this.completionsByDay(
        user_id,
        zone,
        dayBounds(first, zone).start,
        dayBounds(last, zone).end,
      );
      const result: TaskCompletionTrend[] = [];
      for (let d = first; d <= last; d = addDays(d, 1)) {
        result.push({
          date: d,
          day: weekdayShort(d),
          completed: counts.get(d) ?? 0,
        });
      }
      return {
        status: 'success',
        message: 'Task completion trend retrieved successfully',
        data: result,
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch task completion trend',
        error: error.message || error,
      };
    }
  }

  /** R6a: completed in that local month, by `completedAt`. */
  async getTaskDistribution(
    user_id: string,
    month: string,
    year: string,
    tz?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskDistribution[];
    error?: string;
  }> {
    try {
      const user = await this.userWithZone(user_id);
      if (!user) {
        throw new NotFoundException(`User with ID ${user_id} not found`);
      }
      const zone = tz ?? userZone(user.timeZone);
      const { start, end } = monthBounds(Number(year), Number(month), zone);

      // My completed tasks this month per project: projects I own or am a
      // member of (not deleted, created before the month's end), labelled
      // with the project title. Owner or member of a live project = may see
      // them. project createdAt is a timestamp (UTC wall time).
      const projects: {
        title: string | null;
        color: string | null;
        value: number;
      }[] = await this.projectsRepository.query(
        `SELECT p."id", p."title", p."color", count(t."id")::int AS "value"
           FROM "project_entity" p
           LEFT JOIN "task_instance_entity" t
             ON t."project_id" = p."project_id" AND t."deletedAt" IS NULL
            AND t."status" = 'Complete'
            AND t."completedAt" >= $2::timestamptz AND t."completedAt" < $3::timestamptz
            AND COALESCE(t."assignee_id", t."user_id") = $1
          WHERE p."deletedAt" IS NULL
            AND p."createdAt" < ($3::timestamptz AT TIME ZONE 'UTC')
            AND (p."user_id" = $1 OR EXISTS (
              SELECT 1 FROM "project_members" m
               WHERE m."project_id" = p."project_id" AND m."user_id" = $1))
          GROUP BY p."id", p."title", p."color"
          ORDER BY p."id" ASC`,
        [user_id, start.toISOString(), end.toISOString()],
      );

      const distributionData = projects.map((row) => ({
        title: row.title || 'Untitled Project',
        value: Number(row.value),
        fill: row.color || '#808080', // Default to gray if no color is set
      }));

      return {
        status: 'success',
        message: 'Task distribution retrieved successfully',
        data: distributionData,
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch project distribution',
        error: error.message || error,
      };
    }
  }

  /**
   * The local months of `year` (1-12, ascending) in which the distribution
   * above has a count: the same rows (my completed tasks in a live project I
   * own or am a member of, created before that month's end), grouped by the
   * local month of `completedAt`. The FE month select lists only these.
   */
  async getTaskDistributionMonths(
    user_id: string,
    year: string,
    tz?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: number[];
    error?: string;
  }> {
    try {
      const user = await this.userWithZone(user_id);
      if (!user) {
        throw new NotFoundException(`User with ID ${user_id} not found`);
      }
      const zone = tz ?? userZone(user.timeZone);
      const y = Number(year);
      const start = monthBounds(y, 1, zone).start;
      const end = monthBounds(y, 12, zone).end;
      // The local month start of completedAt + 1 month, as the instant
      // (timestamptz) and then as UTC wall time to compare with createdAt.
      const monthEndUtc = `((date_trunc('month', t."completedAt" AT TIME ZONE $2) + interval '1 month') AT TIME ZONE $2 AT TIME ZONE 'UTC')`;
      const rows: { m: number }[] = await this.projectsRepository.query(
        `SELECT DISTINCT EXTRACT(MONTH FROM t."completedAt" AT TIME ZONE $2)::int AS "m"
           FROM "task_instance_entity" t
           JOIN "project_entity" p ON p."project_id" = t."project_id"
          WHERE t."deletedAt" IS NULL
            AND t."status" = 'Complete'
            AND t."completedAt" >= $3::timestamptz AND t."completedAt" < $4::timestamptz
            AND COALESCE(t."assignee_id", t."user_id") = $1
            AND p."deletedAt" IS NULL
            AND p."createdAt" < ${monthEndUtc}
            AND (p."user_id" = $1 OR EXISTS (
              SELECT 1 FROM "project_members" m
               WHERE m."project_id" = p."project_id" AND m."user_id" = $1))
          ORDER BY "m" ASC`,
        [user_id, zone, start.toISOString(), end.toISOString()],
      );
      return {
        status: 'success',
        message: 'Task distribution months retrieved successfully',
        data: rows.map((r) => Number(r.m)),
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch task distribution months',
        error: error.message || error,
      };
    }
  }

  /** R6a: every day of the local month, completions by local day of `completedAt`. */
  async getCalendarHeatmap(
    user_id: string,
    month: string,
    year: string,
    tz?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: CalendarHeatmap[];
    error?: string;
  }> {
    try {
      const user = await this.userWithZone(user_id);
      if (!user) {
        throw new NotFoundException(`User with ID ${user_id} not found`);
      }
      const zone = tz ?? userZone(user.timeZone);
      const y = Number(year);
      const mo = Number(month);
      const { start, end } = monthBounds(y, mo, zone);
      const counts = await this.completionsByDay(user_id, zone, start, end);
      const allDays: CalendarHeatmap[] = [];
      for (let d = 1; d <= daysInMonth(y, mo); d++) {
        const date = calendarDate(y, mo, d);
        allDays.push({ date, value: counts.get(date) ?? 0 });
      }
      return {
        status: 'success',
        message: 'Calendar heatmap data retrieved successfully',
        data: allDays,
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch calendar heatmap data',
        error: error.message || error,
      };
    }
  }
}
