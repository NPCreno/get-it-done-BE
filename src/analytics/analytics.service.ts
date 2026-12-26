import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { AnalyticsRollupService } from './analytics-rollup.service';
import {
  activeWindows,
  computeDay,
  countingSince,
  CounterEvent,
  DayMetrics,
} from './day-metrics';
import { previousOf, Range } from './range';
import { addDays, daysBetween, rate } from './utc-days';

const A = API_CONTRACT.analytics;
const int = (v: unknown): number => Number(v ?? 0) || 0;
const SOURCES_MAX = 10;
const MB = 1024 * 1024;

type Series = { date: string; m: DayMetrics | null }[];

/** A group of 1..minGroup-1 people: its number is never shown. */
export const isSmall = (n: number) => n > 0 && n < A.minGroup;

/** Bytes from an env var in MB, else the default (MB). */
function capBytes(name: string, defMb: number): number {
  const raw = process.env[name];
  const mb = raw && /^\d{1,7}$/.test(raw) ? Number(raw) : defMb;
  return mb * MB;
}

/**
 * ANL-01: what the admin dashboard reads. Aggregates only: every answer is
 * counts, shares and dates. No query here puts an email, a name, a user id,
 * a task's text or an IP into an answer, and any group of 1..minGroup-1
 * people shows no number. Closed days come from daily_stats (rolled up
 * first, idempotent); today is computed live.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly rollup: AnalyticsRollupService,
  ) {}

  today(): Promise<string> {
    return this.rollup.today();
  }

  private async meta(range: Range, compare: boolean) {
    const r: { d: string | null }[] = await this.dataSource.query(
      `SELECT max("day")::text AS d FROM "daily_stats"`,
    );
    return {
      range,
      previousRange: compare ? previousOf(range) : null,
      asOf: new Date().toISOString(),
      closedThrough: r[0]?.d ?? null,
    };
  }

  /** The range's days, oldest first: rolled up, plus today live. */
  private async series(range: Range): Promise<Series> {
    const today = await this.today();
    const rows: { day: string; metrics: DayMetrics }[] =
      await this.dataSource.query(
        `SELECT "day"::text AS day, "metrics" FROM "daily_stats"
          WHERE "day" >= $1 AND "day" <= $2`,
        [range.from, range.to],
      );
    const byDay = new Map(rows.map((r) => [r.day, r.metrics]));
    if (range.to >= today && range.from <= today)
      byDay.set(
        today,
        await computeDay(
          this.dataSource,
          today,
          today,
          await countingSince(this.dataSource),
        ),
      );
    return daysBetween(range.from, range.to).map((date) => ({
      date,
      m: byDay.get(date) ?? null,
    }));
  }

  private async both(range: Range, compare: boolean) {
    await this.rollup.rollup();
    const s = await this.series(range);
    const p = compare ? await this.series(previousOf(range)) : null;
    return { s, p };
  }

  // ---------- growth ----------

  async growth(range: Range, compare: boolean) {
    const { s, p } = await this.both(range, compare);
    const sum = (x: Series) => x.reduce((t, { m }) => t + int(m?.signups), 0);
    const inRange = sum(s);
    const methods = Object.fromEntries(A.signupMethods.map((k) => [k, 0]));
    const refs = new Map<string, number>();
    const camps = new Map<string, number>();
    for (const { m } of s) {
      if (!m) continue;
      for (const k of A.signupMethods) methods[k] += int(m.methods?.[k]);
      for (const [k, n] of Object.entries(m.refs ?? {}))
        refs.set(k, (refs.get(k) ?? 0) + int(n));
      for (const [k, n] of Object.entries(m.campaigns ?? {}))
        camps.set(k, (camps.get(k) ?? 0) + int(n));
    }
    const verified: { m: string; n: number; v: number }[] =
      await this.dataSource.query(
        `SELECT COALESCE("signupMethod", 'email') AS m, count(*)::int AS n,
                count(*) FILTER (WHERE "emailVerifiedAt" IS NOT NULL)::int AS v
           FROM "users"
          WHERE "createdAt" >= $1::date AND "createdAt" < $2::date + 1
          GROUP BY 1`,
        [range.from, range.to],
      );
    const vBy = new Map(verified.map((r) => [r.m, r]));
    const t = await this.totals(range.from);
    const tp = p ? await this.totals(previousOf(range).from) : null;
    return {
      ...(await this.meta(range, compare)),
      totals: {
        users: t.users,
        usersAtStart: t.before,
        verified: t.verified,
        verifiedRate: rate(t.verified, t.users),
        signupsInRange: inRange,
      },
      previousTotals:
        p && tp
          ? {
              users: t.before,
              usersAtStart: tp.before,
              verified: null,
              verifiedRate: null,
              signupsInRange: sum(p),
            }
          : null,
      series: s.map(({ date, m }) => ({ date, signups: int(m?.signups) })),
      previousSeries: p
        ? p.map(({ date, m }) => ({ date, signups: int(m?.signups) }))
        : null,
      methods: A.signupMethods.map((method) => {
        const count = methods[method];
        if (isSmall(count))
          return {
            method,
            count: null,
            rate: null,
            verifiedRate: null,
            small: true,
          };
        const v = vBy.get(method);
        return {
          method,
          count,
          rate: rate(count, inRange),
          verifiedRate: v ? rate(int(v.v), int(v.n)) : null,
          small: false,
        };
      }),
      sources: groups(refs, inRange),
      campaigns: groups(camps, inRange),
    };
  }

  /** Live accounts now, and those made before `from` (UTC day). */
  private async totals(from: string) {
    const r: { users: number; verified: number; before: number }[] =
      await this.dataSource.query(
        `SELECT count(*)::int AS users,
                count(*) FILTER (WHERE "emailVerifiedAt" IS NOT NULL)::int AS verified,
                count(*) FILTER (WHERE "createdAt" < $1::date)::int AS before
           FROM "users" WHERE "deletedAt" IS NULL`,
        [from],
      );
    return {
      users: int(r[0]?.users),
      verified: int(r[0]?.verified),
      before: int(r[0]?.before),
    };
  }

  // ---------- engagement ----------

  async engagement(range: Range, compare: boolean) {
    const { s, p } = await this.both(range, compare);
    const today = await this.today();
    let active: {
      dau: number | null;
      wau: number | null;
      mau: number | null;
      stickiness: number | null;
    };
    if (range.to === today) {
      const r: { dau: number }[] = await this.dataSource.query(
        `SELECT count(*)::int AS dau FROM "users"
          WHERE "deletedAt" IS NULL AND "lastActiveOn" = $1::date`,
        [today],
      );
      const w = await activeWindows(this.dataSource, today, today);
      const dau = int(r[0]?.dau);
      active = {
        dau,
        wau: w.wau,
        mau: w.mau,
        stickiness: rate(dau, w.mau ?? 0),
      };
    } else active = lastActive(s);
    const day = (m: DayMetrics | null, date: string) => ({
      date,
      dau: m?.dau ?? null,
      wau: m?.wau ?? null,
      mau: m?.mau ?? null,
      tasksCreated: int(m?.tasksCreated),
      tasksCompleted: int(m?.tasksCompleted),
    });
    return {
      ...(await this.meta(range, compare)),
      active,
      previousActive: p ? lastActive(p) : null,
      series: s.map(({ date, m }) => day(m, date)),
      previousSeries: p ? p.map(({ date, m }) => day(m, date)) : null,
      activation: await this.activation(range),
      previousActivation: p ? await this.activation(previousOf(range)) : null,
      retention: await this.retention(range.to),
      features: await this.features(range),
    };
  }

  /** Accounts made in the range (and at least 24 h ago) that made a task within 24 h. */
  private async activation(range: Range) {
    const r: { cohort: number; activated: number }[] =
      await this.dataSource.query(
        `SELECT count(*)::int AS cohort,
                count(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM "task_instance_entity" t
                   WHERE t."user_id" = u."user_id"
                     AND t."templateId" IS NULL AND t."occurrenceDate" IS NULL
                     AND t."createdAt" < u."createdAt" + make_interval(hours => $3))
                  OR EXISTS (
                  SELECT 1 FROM "task_template_entity" tt
                   WHERE tt."user_id" = u."user_id"
                     AND tt."createdAt" < u."createdAt" + make_interval(hours => $3))
                )::int AS activated
           FROM "users" u
          WHERE u."createdAt" >= $1::date AND u."createdAt" < $2::date + 1
            AND u."createdAt" <= (now() AT TIME ZONE 'UTC')
                                 - make_interval(hours => $3)`,
        [range.from, range.to, A.activationHours],
      );
    const cohort = int(r[0]?.cohort);
    const activated = int(r[0]?.activated);
    return { cohort, activated, rate: rate(activated, cohort) };
  }

  /**
   * Weekly signup cohorts (Monday, UTC) up to the week of `to`: the share
   * that used the app again N days or more after signing up (lastActiveOn).
   * A day is null while the cohort's youngest account is younger than N
   * days; every share is null for a small cohort (small: true).
   */
  private async retention(to: string) {
    const rows: {
      week: string;
      size: number;
      d1: number;
      d7: number;
      d30: number;
    }[] = await this.dataSource.query(
      `SELECT to_char(date_trunc('week', u."createdAt"), 'YYYY-MM-DD') AS week,
                count(*)::int AS size,
                count(*) FILTER (WHERE u."lastActiveOn" >= u."createdAt"::date + 1)::int AS d1,
                count(*) FILTER (WHERE u."lastActiveOn" >= u."createdAt"::date + 7)::int AS d7,
                count(*) FILTER (WHERE u."lastActiveOn" >= u."createdAt"::date + 30)::int AS d30
           FROM "users" u
          WHERE u."createdAt" >= date_trunc('week', $1::date)
                                 - make_interval(weeks => $2::int - 1)
            AND u."createdAt" < $1::date + 1
          GROUP BY 1`,
      [to, A.cohortWeeks],
    );
    const byWeek = new Map(rows.map((r) => [r.week, r]));
    const today = await this.today();
    const last = mondayOf(to);
    const out = [];
    for (let i = A.cohortWeeks - 1; i >= 0; i--) {
      const week = addDays(last, -7 * i);
      const r = byWeek.get(week);
      const size = int(r?.size);
      const small = isSmall(size);
      const share = (n: number, after: number) =>
        small || size === 0 || addDays(week, 6 + after) > today
          ? null
          : rate(n, size);
      out.push({
        week,
        size,
        day1: share(int(r?.d1), 1),
        day7: share(int(r?.d7), 7),
        day30: share(int(r?.d30), 30),
        small,
      });
    }
    return out;
  }

  /** Over the accounts active in the range (lastActiveOn on or after `from`). */
  private async features(range: Range) {
    const r: {
      active: number;
      bulletin: number;
      legacy: number;
      boards: number;
      repeating: number;
      pomodoro: number;
      search: number;
    }[] = await this.dataSource.query(
      `WITH a AS (
         SELECT "user_id", "dashboardMode" FROM "users"
          WHERE "deletedAt" IS NULL AND "lastActiveOn" >= $1::date)
       SELECT
         (SELECT count(*) FROM a)::int AS active,
         (SELECT count(*) FROM a WHERE "dashboardMode" = 'bulletin')::int AS bulletin,
         (SELECT count(*) FROM a WHERE "dashboardMode" IS DISTINCT FROM 'bulletin')::int AS legacy,
         (SELECT count(*) FROM a WHERE EXISTS (
            SELECT 1 FROM "project_entity" p
             WHERE p."user_id" = a."user_id" AND p."deletedAt" IS NULL))::int AS boards,
         (SELECT count(*) FROM a WHERE EXISTS (
            SELECT 1 FROM "task_template_entity" t
             WHERE t."user_id" = a."user_id" AND t."deletedAt" IS NULL))::int AS repeating,
         (SELECT count(*) FROM a WHERE EXISTS (
            SELECT 1 FROM "focus_session_entity" f
             WHERE f."user_id" = a."user_id"
               AND f."started_at" >= ($1::date)::timestamp AT TIME ZONE 'UTC'
               AND f."started_at" < ($2::date + 1)::timestamp AT TIME ZONE 'UTC'))::int AS pomodoro,
         (SELECT COALESCE(sum("count"), 0) FROM "daily_counters"
           WHERE "event" = 'search' AND "day" >= $1::date AND "day" <= $2::date)::int AS search`,
      [range.from, range.to],
    );
    const active = int(r[0]?.active);
    const users = (
      key: 'bulletin' | 'legacy' | 'boards' | 'repeating' | 'pomodoro',
    ) => {
      const n = int(r[0]?.[key]);
      return isSmall(n)
        ? { key, users: null, rate: null, count: null, small: true }
        : { key, users: n, rate: rate(n, active), count: null, small: false };
    };
    return [
      users('bulletin'),
      users('legacy'),
      users('boards'),
      users('repeating'),
      users('pomodoro'),
      {
        key: 'search',
        users: null,
        rate: null,
        count: int(r[0]?.search),
        small: false,
      },
    ];
  }

  // ---------- health ----------

  async health(range: Range, compare: boolean) {
    const { s, p } = await this.both(range, compare);
    const c = (m: DayMetrics | null, ...e: CounterEvent[]) =>
      m?.counters ? e.reduce((t, k) => t + int(m.counters?.[k]), 0) : null;
    const day = (m: DayMetrics | null, date: string) => ({
      date,
      loginFailed: c(m, 'login_failed'),
      rateLimited: c(m, 'rate_limited'),
      emailSent: c(m, 'email_sent_verify', 'email_sent_reset'),
      emailFailed: c(m, 'email_failed_verify', 'email_failed_reset'),
      trashPurgeRuns: c(m, 'trash_purge_run'),
      trashPurged: c(m, 'trash_purged'),
    });
    const email = A.emailKinds.map((kind) => {
      let sent = 0;
      let failed = 0;
      for (const { m } of s) {
        sent += int(m?.counters?.[`email_sent_${kind}`]);
        failed += int(m?.counters?.[`email_failed_${kind}`]);
      }
      return { kind, sent, failed, failRate: rate(failed, sent + failed) };
    });
    const st: {
      stickers: number;
      backgrounds: number;
      bytes: string;
      db: string;
    }[] = await this.dataSource.query(
      `SELECT count(*) FILTER (WHERE "kind" = 'sticker')::int AS stickers,
                count(*) FILTER (WHERE "kind" = 'background')::int AS backgrounds,
                COALESCE(sum("bytes"), 0)::text AS bytes,
                pg_database_size(current_database())::text AS db
           FROM "user_uploads"`,
    );
    return {
      ...(await this.meta(range, compare)),
      series: s.map(({ date, m }) => day(m, date)),
      previousSeries: p ? p.map(({ date, m }) => day(m, date)) : null,
      email,
      runs: await this.runs('trash_purge', range),
      storage: {
        stickers: int(st[0]?.stickers),
        backgrounds: int(st[0]?.backgrounds),
        uploadBytes: int(st[0]?.bytes),
        uploadCapBytes: capBytes('ANALYTICS_UPLOAD_CAP_MB', 1024),
        databaseBytes: int(st[0]?.db),
        databaseCapBytes: capBytes('ANALYTICS_DB_CAP_MB', 512),
        maxStickersPerUser: API_CONTRACT.bulletin.maxStickers,
      },
    };
  }

  private async runs(job: (typeof A.jobs)[number], range: Range) {
    const sum: { n: number; ok: number }[] = await this.dataSource.query(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE "ok")::int AS ok
         FROM "job_runs"
        WHERE "job" = $1
          AND "startedAt" >= ($2::date)::timestamp AT TIME ZONE 'UTC'
          AND "startedAt" < ($3::date + 1)::timestamp AT TIME ZONE 'UTC'`,
      [job, range.from, range.to],
    );
    const latest: { at: Date; items: number; ms: number; ok: boolean }[] =
      await this.dataSource.query(
        `SELECT "startedAt" AS at, "items", "ms", "ok" FROM "job_runs"
          WHERE "job" = $1 ORDER BY "startedAt" DESC LIMIT $2`,
        [job, A.jobRunsMax],
      );
    const n = int(sum[0]?.n);
    const ok = int(sum[0]?.ok);
    return {
      job,
      inRange: n,
      ok,
      failed: n - ok,
      latest: latest.map((r) => ({
        startedAt: new Date(r.at).toISOString(),
        items: int(r.items),
        ms: int(r.ms),
        ok: Boolean(r.ok),
      })),
    };
  }

  // ---------- feedback ----------

  /** Newest first. The writer and the page are never read. */
  async feedback(
    range: Range,
    compare: boolean,
    f: {
      category: string | null;
      q: string | null;
      offset: number;
      limit: number;
    },
  ) {
    const inRange = `"createdAt" >= ($1::date)::timestamp AT TIME ZONE 'UTC'
      AND "createdAt" < ($2::date + 1)::timestamp AT TIME ZONE 'UTC'`;
    const like =
      f.q === null ? null : `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const qSql = `($3::text IS NULL OR "message" ILIKE $3)`;
    const counts: { category: string; n: number }[] =
      await this.dataSource.query(
        `SELECT "category", count(*)::int AS n FROM "feedback"
        WHERE ${inRange} AND ${qSql} GROUP BY 1`,
        [range.from, range.to, like],
      );
    const by = Object.fromEntries(
      API_CONTRACT.feedback.categories.map((k) => [k, 0]),
    ) as Record<string, number>;
    for (const r of counts) by[r.category] = int(r.n);
    const all = Object.values(by).reduce((a, b) => a + b, 0);
    const items: {
      id: string;
      category: string;
      message: string;
      at: Date;
      read: boolean;
    }[] = await this.dataSource.query(
      `SELECT "id", "category", "message", "createdAt" AS at,
                ("readAt" IS NOT NULL) AS read
           FROM "feedback"
          WHERE ${inRange} AND ${qSql}
            AND ($4::text IS NULL OR "category" = $4)
          ORDER BY "createdAt" DESC, "id" DESC
          OFFSET $5 LIMIT $6`,
      [range.from, range.to, like, f.category, f.offset, f.limit],
    );
    const one = async (sql: string, params: unknown[]) => {
      const rows: { n: number }[] = await this.dataSource.query(sql, params);
      return int(rows[0]?.n);
    };
    const prev = previousOf(range);
    return {
      ...(await this.meta(range, compare)),
      total: f.category === null ? all : int(by[f.category]),
      counts: { all, ...by },
      unread: await one(
        `SELECT count(*)::int AS n FROM "feedback" WHERE "readAt" IS NULL`,
        [],
      ),
      newInRange: await one(
        `SELECT count(*)::int AS n FROM "feedback" WHERE ${inRange}`,
        [range.from, range.to],
      ),
      previousNewInRange: compare
        ? await one(
            `SELECT count(*)::int AS n FROM "feedback" WHERE ${inRange}`,
            [prev.from, prev.to],
          )
        : null,
      items: items.map((r) => ({
        id: r.id,
        category: r.category,
        message: r.message,
        createdAt: new Date(r.at).toISOString(),
        read: Boolean(r.read),
      })),
    };
  }

  /** Marks one feedback read (idempotent); false when there is no such row. */
  async markRead(id: string): Promise<boolean> {
    const r: unknown[] = await this.dataSource.query(
      `UPDATE "feedback" SET "readAt" = COALESCE("readAt", now())
        WHERE "id" = $1 RETURNING 1`,
      [id],
    );
    // TypeORM answers [rows, count] for an UPDATE ... RETURNING.
    const rows = Array.isArray(r[0]) ? (r[0] as unknown[]) : r;
    return rows.length > 0;
  }
}

/** Big groups by count; the small ones folded into one 'other' row. */
function groups(m: Map<string, number>, total: number) {
  const rows = [...m.entries()].filter(([, n]) => n > 0);
  const big = rows
    .filter(([, n]) => !isSmall(n))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const out: {
    ref: string;
    count: number | null;
    rate: number | null;
    groups: number | null;
  }[] = big.slice(0, SOURCES_MAX).map(([ref, count]) => ({
    ref,
    count,
    rate: rate(count, total),
    groups: null,
  }));
  const restBig = big.slice(SOURCES_MAX);
  const small = rows.filter(([, n]) => isSmall(n)).length;
  if (restBig.length > 0 || small > 0) {
    const n = restBig.reduce((t, [, c]) => t + c, 0);
    out.push({
      ref: 'other',
      // Only the big groups past the top 10 may be counted here.
      count: small > 0 ? null : n,
      rate: small > 0 ? null : rate(n, total),
      groups: restBig.length + small,
    });
  }
  return out;
}

function lastActive(s: Series) {
  const m = s[s.length - 1]?.m ?? null;
  const dau = m?.dau ?? null;
  const mau = m?.mau ?? null;
  return {
    dau,
    wau: m?.wau ?? null,
    mau,
    stickiness: dau !== null && mau !== null ? rate(dau, mau) : null,
  };
}

function mondayOf(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}
