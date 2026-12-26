import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { computeDay, countingSince, DayMetrics } from './day-metrics';
import { timedJob } from './usage';
import { TODAY_SQL } from './usage.service';
import { addDays } from './utc-days';

/**
 * ANL-01: the nightly rollup. Every closed UTC day that has no daily_stats
 * row yet (from the first signup, at most rollupBackfillDays back) gets one.
 * Idempotent: a day is written once (ON CONFLICT DO NOTHING), so the cron,
 * the FE's daily call and a dashboard read can overlap.
 */
@Injectable()
export class AnalyticsRollupService {
  private readonly logger = new Logger('analytics');
  private running: Promise<number> | null = null;

  constructor(private readonly dataSource: DataSource) {}

  async today(): Promise<string> {
    const r: { d: string }[] = await this.dataSource.query(
      `SELECT ${TODAY_SQL}::text AS d`,
    );
    return r[0].d;
  }

  @Cron('20 0 * * *', { timeZone: 'UTC' })
  async nightly(): Promise<void> {
    await this.scheduled().catch((e: unknown) =>
      this.logger.error(
        `rollup failed (${e instanceof Error ? e.name : 'unknown'})`,
      ),
    );
  }

  /** The cron and the FE's daily call: a recorded run, then old runs pruned. */
  async scheduled(): Promise<number> {
    const days = await timedJob('analytics_rollup', () => this.rollup());
    await this.dataSource.query(
      `DELETE FROM "job_runs" WHERE "startedAt" < now() - make_interval(days => $1)`,
      [API_CONTRACT.analytics.jobRunsKeepDays],
    );
    return days;
  }

  /** Writes the missing closed days; answers how many it wrote. */
  rollup(): Promise<number> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<number> {
    const today = await this.today();
    const r: { last: string | null; first: string | null }[] =
      await this.dataSource.query(
        `SELECT (SELECT max("day")::text FROM "daily_stats") AS last,
                (SELECT min("createdAt")::date::text FROM "users") AS first`,
      );
    const floor = addDays(today, -API_CONTRACT.analytics.rollupBackfillDays);
    let from = r[0]?.last ? addDays(r[0].last, 1) : floor;
    if (from < floor) from = floor;
    const first = r[0]?.first ?? null;
    // No account yet: nothing to count.
    if (first === null) return 0;
    if (from < first) from = first;
    const since = await countingSince(this.dataSource);

    let written = 0;
    for (let day = from; day < today; day = addDays(day, 1)) {
      const metrics: DayMetrics = await computeDay(
        this.dataSource,
        day,
        today,
        since,
      );
      const res: unknown[] = await this.dataSource.query(
        `INSERT INTO "daily_stats" ("day", "metrics") VALUES ($1, $2::jsonb)
         ON CONFLICT ("day") DO NOTHING RETURNING 1`,
        [day, JSON.stringify(metrics)],
      );
      written += res.length;
    }
    if (written > 0) this.logger.log(`rollup wrote ${written} day(s)`);
    return written;
  }
}
