import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import {
  computeStreak,
  isLongestRun,
  nextMilestone,
  StreakInfo,
} from './streak';
import { myTasks } from './task-scope';
import { localDaySql } from './local-days';
import { zoneFor } from './user-zone';
import { dayBounds, localDate } from 'src/common/local-time';

/** R6a: the streak route's data. `count` is unchanged; the rest is new. */
export interface StreakView {
  count: number;
  /** The longest run ever, in days (>= count). */
  longest: number;
  /** count > 0 and count >= longest. */
  isLongest: boolean;
  /** A streak award (user_awards `streak:%`) was given today, local. */
  newMilestoneToday: boolean;
  /** The next streak threshold of notification.rules.json above count, or null. */
  nextMilestone: number | null;
}

/**
 * R6a: the streak counts local days of `completedAt` (never `updatedAt`) in
 * the request's `tz`, else the user's stored zone, else UTC. The award
 * listener always uses the stored zone.
 */
@Injectable()
export class TaskStreakService {
  constructor(
    @InjectRepository(TaskInstanceEntity)
    private readonly taskInstanceRepository: Repository<TaskInstanceEntity>,
  ) {}

  /** The clock (int tests pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  /** The user's stored zone (UTC when unset); MCP get_dashboard uses it too. */
  storedZone(user_id: string): Promise<string> {
    return zoneFor(this.taskInstanceRepository.manager, user_id);
  }

  /** One query: the distinct local dates with a completion of my tasks. */
  private async loadStreak(user_id: string, tz: string): Promise<StreakInfo> {
    const rows = await this.taskInstanceRepository
      .createQueryBuilder('t')
      .select(`DISTINCT ${localDaySql('"t"."completedAt"', ':tz')}`, 'day')
      .where(myTasks('t'), { uid: user_id })
      .andWhere(`t.status = 'Complete'`)
      .andWhere('t.completedAt IS NOT NULL')
      .setParameter('tz', tz)
      .getRawMany<{ day: string }>();
    const days = new Set(rows.map((r) => r.day));
    return computeStreak(days, localDate(this.now(), tz));
  }

  /** Streak count plus the run's start date. Used by the award listener only; throws on error. */
  async getStreakInfo(user_id: string): Promise<StreakInfo> {
    return this.loadStreak(user_id, await this.storedZone(user_id));
  }

  public async getStreakCount(
    user_id: string,
    tz?: string,
  ): Promise<{
    status: 'success' | 'error';
    message: string;
    data?: StreakView;
    error?: any;
  }> {
    try {
      const zone = await zoneFor(
        this.taskInstanceRepository.manager,
        user_id,
        tz,
      );
      const s = await this.loadStreak(user_id, zone);
      const { start, end } = dayBounds(localDate(this.now(), zone), zone);
      const award: { found: boolean }[] =
        await this.taskInstanceRepository.query(
          `SELECT EXISTS (SELECT 1 FROM "user_awards"
             WHERE "user_id" = $1 AND "award_key" LIKE 'streak:%'
               AND "created_at" >= $2::timestamptz AND "created_at" < $3::timestamptz) AS "found"`,
          [user_id, start.toISOString(), end.toISOString()],
        );
      return {
        status: 'success',
        message: 'Streak count retrieved successfully',
        data: {
          count: s.count,
          longest: s.longest,
          isLongest: isLongestRun(s),
          newMilestoneToday: award[0]?.found === true,
          nextMilestone: nextMilestone(s.count),
        },
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to retrieve streak count',
        error: error instanceof Error ? error.message : error,
      };
    }
  }
}
