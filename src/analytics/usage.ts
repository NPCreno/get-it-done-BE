import { API_CONTRACT } from 'src/common/api-contract';

/**
 * ANL-01: the one place other modules report usage, without injecting
 * anything (guards, mail and the throttler guard stay as they are).
 * `UsageService` installs the sink when the app starts; with no sink (unit
 * tests, a script) every call is a no-op. Never pass anything about a person
 * but the user id to `touchActivity`, which only moves "lastActiveOn".
 */
export type UsageEvent = (typeof API_CONTRACT.analytics.events)[number];

export type JobName = (typeof API_CONTRACT.analytics.jobs)[number];

export interface JobRun {
  job: JobName;
  startedAt: Date;
  ms: number;
  items: number;
  ok: boolean;
}

export interface UsageSink {
  bump(event: UsageEvent, n: number): void;
  touch(userId: string): void;
  run(r: JobRun): void;
}

let sink: UsageSink | null = null;

export function setUsageSink(next: UsageSink | null): void {
  sink = next;
}

/** +n to today's (UTC) count of `event`. Never throws, never waits. */
export function bumpUsage(event: UsageEvent, n = 1): void {
  if (!Number.isInteger(n) || n <= 0) return;
  sink?.bump(event, n);
}

/** A scheduled job finished (or failed): one job_runs row. Never throws. */
export function recordJobRun(r: JobRun): void {
  sink?.run(r);
}

/**
 * Runs `work` (which answers how many items it handled) and records the run,
 * ok or not; the error still reaches the caller.
 */
export async function timedJob(
  job: JobName,
  work: () => Promise<number>,
): Promise<number> {
  const startedAt = new Date();
  try {
    const items = await work();
    recordJobRun({
      job,
      startedAt,
      ms: Date.now() - startedAt.getTime(),
      items,
      ok: true,
    });
    return items;
  } catch (e) {
    recordJobRun({
      job,
      startedAt,
      ms: Date.now() - startedAt.getTime(),
      items: 0,
      ok: false,
    });
    throw e;
  }
}

/** The user used the app today: moves lastActiveOn at most once a day. */
export function touchActivity(userId: string): void {
  if (typeof userId !== 'string' || userId === '') return;
  sink?.touch(userId);
}
