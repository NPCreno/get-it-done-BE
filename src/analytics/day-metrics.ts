import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { addDays } from './utc-days';

const A = API_CONTRACT.analytics;
type Db = DataSource | EntityManager;
export type SignupMethod = (typeof A.signupMethods)[number];
export type CounterEvent = (typeof A.events)[number];

/**
 * ANL-01: one UTC day in numbers. Everything is a count; no user id, email
 * or text is ever read into it. `dau` and `counters` are null for days
 * before counting started (the first daily_counters row), `wau`/`mau` for
 * days the rollup can no longer see (only the newest two days are known).
 */
export interface DayMetrics {
  signups: number;
  methods: Record<SignupMethod, number>;
  refs: Record<string, number>;
  campaigns: Record<string, number>;
  tasksCreated: number;
  tasksCompleted: number;
  dau: number | null;
  wau: number | null;
  mau: number | null;
  counters: Record<CounterEvent, number> | null;
}

const int = (v: unknown): number => Number(v ?? 0) || 0;

/** The first UTC day anything was counted, or null. */
export async function countingSince(db: Db): Promise<string | null> {
  const r: { d: string | null }[] = await db.query(
    `SELECT min("day")::text AS d FROM "daily_counters"`,
  );
  return r[0]?.d ?? null;
}

/**
 * Users active (lastActiveOn) in the 7 / 30 days ending `day`. Exact for
 * today; for yesterday it also counts anyone whose first activity is today
 * (lastActiveOn only moves forward). Older days return null.
 */
export async function activeWindows(
  db: Db,
  day: string,
  today: string,
): Promise<{ wau: number | null; mau: number | null }> {
  if (day < addDays(today, -1)) return { wau: null, mau: null };
  const r: { wau: number; mau: number }[] = await db.query(
    `SELECT count(*) FILTER (WHERE "lastActiveOn" > $1::date - 7)::int AS wau,
            count(*) FILTER (WHERE "lastActiveOn" > $1::date - 30)::int AS mau
       FROM "users" WHERE "deletedAt" IS NULL AND "lastActiveOn" IS NOT NULL`,
    [day],
  );
  return { wau: int(r[0]?.wau), mau: int(r[0]?.mau) };
}

export async function computeDay(
  db: Db,
  day: string,
  today: string,
  since: string | null,
): Promise<DayMetrics> {
  // "createdAt" is a UTC wall-clock timestamp, so its date is the UTC date.
  const byMethod: { m: string; n: number }[] = await db.query(
    `SELECT COALESCE("signupMethod", 'email') AS m, count(*)::int AS n
       FROM "users"
      WHERE "createdAt" >= $1::date AND "createdAt" < $1::date + 1
      GROUP BY 1`,
    [day],
  );
  const byRef: { r: string; n: number }[] = await db.query(
    `SELECT COALESCE("signupRef", 'direct') AS r, count(*)::int AS n
       FROM "users"
      WHERE "createdAt" >= $1::date AND "createdAt" < $1::date + 1
      GROUP BY 1`,
    [day],
  );
  const byCampaign: { c: string; n: number }[] = await db.query(
    `SELECT "signupCampaign" AS c, count(*)::int AS n
       FROM "users"
      WHERE "createdAt" >= $1::date AND "createdAt" < $1::date + 1
        AND "signupCampaign" IS NOT NULL
      GROUP BY 1`,
    [day],
  );
  // Made by a person: one-off tasks (not a repeating day the generator made)
  // and new repeating tasks. Done: completedAt on that UTC day.
  const tasks: { created: number; done: number }[] = await db.query(
    `SELECT
       (SELECT count(*) FROM "task_instance_entity"
         WHERE "templateId" IS NULL AND "occurrenceDate" IS NULL
           AND "createdAt" >= $1::date AND "createdAt" < $1::date + 1)
     + (SELECT count(*) FROM "task_template_entity"
         WHERE "createdAt" >= $1::date AND "createdAt" < $1::date + 1)
       AS created,
       (SELECT count(*) FROM "task_instance_entity"
         WHERE "completedAt" >= ($1::date)::timestamp AT TIME ZONE 'UTC'
           AND "completedAt" < ($1::date + 1)::timestamp AT TIME ZONE 'UTC')
       AS done`,
    [day],
  );

  const methods = Object.fromEntries(
    A.signupMethods.map((m) => [m, 0]),
  ) as Record<SignupMethod, number>;
  let signups = 0;
  for (const row of byMethod) {
    const n = int(row.n);
    signups += n;
    if ((A.signupMethods as readonly string[]).includes(row.m))
      methods[row.m as SignupMethod] += n;
    else methods.email += n;
  }
  const refs: Record<string, number> = {};
  for (const row of byRef) refs[row.r] = int(row.n);
  const campaigns: Record<string, number> = {};
  for (const row of byCampaign) campaigns[row.c] = int(row.n);

  let counters: Record<CounterEvent, number> | null = null;
  if (since !== null && day >= since) {
    const rows: { e: string; n: number }[] = await db.query(
      `SELECT "event" AS e, "count" AS n FROM "daily_counters" WHERE "day" = $1`,
      [day],
    );
    counters = Object.fromEntries(A.events.map((e) => [e, 0])) as Record<
      CounterEvent,
      number
    >;
    for (const row of rows)
      if ((A.events as readonly string[]).includes(row.e))
        counters[row.e as CounterEvent] = int(row.n);
  }
  const { wau, mau } = await activeWindows(db, day, today);
  return {
    signups,
    methods,
    refs,
    campaigns,
    tasksCreated: int(tasks[0]?.created),
    tasksCompleted: int(tasks[0]?.done),
    dau: counters ? counters.active_user : null,
    wau,
    mau,
    counters,
  };
}
