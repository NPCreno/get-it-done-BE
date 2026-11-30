import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { PURGE_AFTER_DAYS } from './account.service';

/** At most this many accounts per run (the next run takes the rest). */
const PURGE_BATCH = 100;

/**
 * R4a: hard-deletes accounts self-deleted more than PURGE_AFTER_DAYS ago,
 * through the existing cascades (their projects with those projects' tasks
 * and chat, their tasks, tokens, notifications, focus sessions, ...). Hourly
 * rather than daily: Render's free instance sleeps, so any run that happens
 * catches up. Only soft-deleted rows older than the cutoff are touched.
 */
@Injectable()
export class AccountMaintenanceService {
  private readonly logger = new Logger(AccountMaintenanceService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR)
  async hourly(): Promise<void> {
    try {
      await this.purge();
    } catch (error: any) {
      this.logger.error(`account purge failed: ${error?.message}`);
    }
  }

  /** Returns how many accounts were removed. `now` is injectable for tests. */
  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * 86_400_000);
    let total = 0;
    for (;;) {
      // "deletedAt" is a timestamp (UTC wall time).
      const [, affected]: [unknown, number] = await this.dataSource.query(
        `DELETE FROM "users" WHERE "id" IN (
           SELECT "id" FROM "users"
            WHERE "deletedAt" IS NOT NULL
              AND "deletedAt" < ($1::timestamptz AT TIME ZONE 'UTC')
            ORDER BY "id" LIMIT ${PURGE_BATCH})`,
        [cutoff.toISOString()],
      );
      total += affected;
      if (affected < PURGE_BATCH) break;
    }
    if (total > 0) this.logger.log(`purged ${total} deleted account(s)`);
    return total;
  }
}
