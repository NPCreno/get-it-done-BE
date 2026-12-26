import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { JobRun, setUsageSink, UsageEvent, UsageSink } from './usage';

/** Today's UTC date in SQL. */
export const TODAY_SQL = `(now() AT TIME ZONE 'UTC')::date`;
const MAX_TOUCHED = 50_000;

/**
 * ANL-01: writes the usage counters and the activity day. Fire and forget:
 * a failure logs the event name only and never reaches the request. The
 * in-memory map keeps a user's activity write to once a UTC day per
 * instance (one API instance, like the rate limits).
 */
@Injectable()
export class UsageService implements UsageSink, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('usage');
  private readonly touched = new Map<string, string>();
  private readonly pending = new Set<Promise<unknown>>();

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    setUsageSink(this);
  }

  async onModuleDestroy(): Promise<void> {
    setUsageSink(null);
    await this.settled();
  }

  /** Tests: wait for every write started so far. */
  async settled(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  /** Overridable clock for tests (the UTC day the map is keyed on). */
  today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  bump(event: UsageEvent, n: number): void {
    this.track(
      this.dataSource.query(
        `INSERT INTO "daily_counters" ("day", "event", "count")
         VALUES (${TODAY_SQL}, $1, $2)
         ON CONFLICT ("day", "event")
         DO UPDATE SET "count" = "daily_counters"."count" + EXCLUDED."count"`,
        [event, n],
      ),
      `counter failed event=${event}`,
    );
  }

  run(r: JobRun): void {
    this.track(
      this.dataSource.query(
        `INSERT INTO "job_runs" ("job", "startedAt", "ms", "items", "ok")
         VALUES ($1, $2, $3, $4, $5)`,
        [r.job, r.startedAt, Math.max(0, Math.round(r.ms)), r.items, r.ok],
      ),
      `job run failed job=${r.job}`,
    );
  }

  touch(userId: string): void {
    const day = this.today();
    if (this.touched.get(userId) === day) return;
    if (this.touched.size >= MAX_TOUCHED) this.touched.clear();
    this.touched.set(userId, day);
    // The day's first activity moves lastActiveOn and counts one active
    // user, in one statement, so DAU is exact without a per-day user list.
    const write = this.dataSource.query(
      `WITH t AS (
         UPDATE "users" SET "lastActiveOn" = ${TODAY_SQL}
          WHERE "user_id" = $1 AND "deletedAt" IS NULL
            AND "lastActiveOn" IS DISTINCT FROM ${TODAY_SQL}
         RETURNING 1)
       INSERT INTO "daily_counters" ("day", "event", "count")
       SELECT ${TODAY_SQL}, 'active_user', count(*)::int FROM t
       HAVING count(*) > 0
       ON CONFLICT ("day", "event")
       DO UPDATE SET "count" = "daily_counters"."count" + EXCLUDED."count"`,
      [userId],
    );
    this.track(
      write.catch((e: unknown) => {
        this.touched.delete(userId);
        throw e;
      }),
      'activity failed',
    );
  }

  private track(p: Promise<unknown>, label: string): void {
    const done = p
      .catch((e: unknown) =>
        this.logger.warn(
          `${label} (${e instanceof Error ? e.name : 'unknown'})`,
        ),
      )
      .finally(() => this.pending.delete(done));
    this.pending.add(done);
  }
}
