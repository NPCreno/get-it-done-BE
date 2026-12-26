import { BadRequestException } from '@nestjs/common';
import { API_CONTRACT } from 'src/common/api-contract';
import { addDays } from './utc-days';

const A = API_CONTRACT.analytics;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** ANL-01: a run of UTC days, both ends included. */
export interface Range {
  from: string;
  to: string;
  days: number;
}

function validDay(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

const bad = () => new BadRequestException(A.messages.badRange);

/**
 * `?days=` (ending today) or `?from=&to=`; never past today, at most
 * daysMax days. Anything else is 400 analytics.messages.badRange.
 */
export function parseRange(
  q: { days?: unknown; from?: unknown; to?: unknown },
  today: string,
): Range {
  const given = (v: unknown) => v !== undefined && v !== '';
  if (given(q.from) || given(q.to)) {
    if (given(q.days) || !validDay(q.from) || !validDay(q.to)) throw bad();
    const from = q.from;
    const to = q.to;
    if (to > today || from > to) throw bad();
    const days =
      Math.round(
        (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
          86_400_000,
      ) + 1;
    if (days > A.daysMax) throw bad();
    return { from, to, days };
  }
  let days: number = A.daysDefault;
  if (given(q.days)) {
    if (typeof q.days !== 'string' || !/^\d{1,3}$/.test(q.days)) throw bad();
    days = Number(q.days);
    if (days < 1 || days > A.daysMax) throw bad();
  }
  return { from: addDays(today, 1 - days), to: today, days };
}

/** `?compare=1|true` (or 0/false/absent). */
export function parseCompare(v: unknown): boolean {
  if (v === undefined || v === '' || v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  throw bad();
}

/** The same number of days just before `r`. */
export function previousOf(r: Range): Range {
  return {
    from: addDays(r.from, -r.days),
    to: addDays(r.from, -1),
    days: r.days,
  };
}
