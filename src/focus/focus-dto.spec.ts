import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateFocusSessionDto,
  focusWindowOk,
} from './dto/create-focus-session.dto';

const MIN = 60_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

/** Errors by property, as the global ValidationPipe would report them. */
function errors(body: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const e of validateSync(plainToInstance(CreateFocusSessionDto, body), {
    whitelist: true,
  }))
    out[e.property] = Object.keys(e.constraints ?? {});
  return out;
}

const ok = () => ({
  clientId: '7b2c6f0e-3d1a-4c8e-9f00-0a1b2c3d4e5f',
  startedAt: at(-30 * MIN),
  endedAt: at(-5 * MIN),
  minutes: 25,
});

describe('CreateFocusSessionDto bounds (R3a)', () => {
  it('a normal 25-minute session is valid, with or without a task', () => {
    expect(errors(ok())).toEqual({});
    expect(errors({ ...ok(), taskId: 'task-1' })).toEqual({});
  });

  it('minutes: an integer from 1 to 180', () => {
    expect(errors({ ...ok(), minutes: 0 }).minutes).toContain('min');
    expect(
      errors({
        ...ok(),
        startedAt: at(-200 * MIN),
        endedAt: at(0),
        minutes: 181,
      }).minutes,
    ).toContain('max');
    expect(errors({ ...ok(), minutes: 12.5 }).minutes).toContain('isInt');
    expect(errors({ ...ok(), minutes: '25' }).minutes).toContain('isInt');
    expect(
      errors({
        ...ok(),
        startedAt: at(-181 * MIN),
        endedAt: at(0),
        minutes: 180,
      }),
    ).toEqual({});
  });

  it('minutes: at most the span + 1', () => {
    // a 25-minute span allows 26, not 27
    expect(errors({ ...ok(), minutes: 26 })).toEqual({});
    expect(errors({ ...ok(), minutes: 27 }).minutes).toEqual(['fitsSpan']);
  });

  it('endedAt must be after startedAt', () => {
    const t = at(-10 * MIN);
    expect(
      errors({ ...ok(), startedAt: t, endedAt: t, minutes: 1 }).endedAt,
    ).toEqual(['isAfterStart']);
    expect(
      errors({ ...ok(), startedAt: at(-5 * MIN), endedAt: at(-30 * MIN) })
        .endedAt,
    ).toEqual(['isAfterStart']);
  });

  it('not more than 5 minutes in the future', () => {
    expect(
      errors({ ...ok(), startedAt: at(-20 * MIN), endedAt: at(4 * MIN) }),
    ).toEqual({});
    expect(
      errors({ ...ok(), startedAt: at(-20 * MIN), endedAt: at(6 * MIN) })
        .endedAt,
    ).toEqual(['isInFocusWindow']);
    expect(
      errors({
        ...ok(),
        startedAt: at(10 * MIN),
        endedAt: at(11 * MIN),
        minutes: 1,
      }),
    ).toMatchObject({
      startedAt: ['isInFocusWindow'],
      endedAt: ['isInFocusWindow'],
    });
  });

  it('not more than 7 days in the past', () => {
    const day = 24 * 60 * MIN;
    expect(
      errors({
        ...ok(),
        startedAt: at(-7 * day + 30 * MIN),
        endedAt: at(-7 * day + 55 * MIN),
      }),
    ).toEqual({});
    expect(
      errors({
        ...ok(),
        startedAt: at(-7 * day - 30 * MIN),
        endedAt: at(-7 * day - 5 * MIN),
      }),
    ).toMatchObject({
      startedAt: ['isInFocusWindow'],
      endedAt: ['isInFocusWindow'],
    });
  });

  it('times are ISO 8601 instants with a zone; clientId is a uuid', () => {
    expect(errors({ ...ok(), startedAt: 'yesterday' }).startedAt).toContain(
      'isIso8601',
    );
    expect(
      errors({ ...ok(), endedAt: at(-5 * MIN).replace('Z', '') }).endedAt,
    ).toContain('matches');
    expect(
      errors({ ...ok(), endedAt: at(-5 * MIN).replace('Z', '+00:00') }),
    ).toEqual({});
    expect(errors({ ...ok(), clientId: 'abc' }).clientId).toContain('isUuid');
    expect(errors({ ...ok(), taskId: '' }).taskId).toContain('minLength');
  });

  it('focusWindowOk: the pure bounds', () => {
    const now = Date.parse('2026-11-30T10:00:00Z');
    expect(focusWindowOk('2026-11-30T10:05:00Z', now)).toBe(true);
    expect(focusWindowOk('2026-11-30T10:05:01Z', now)).toBe(false);
    expect(focusWindowOk('2026-11-23T10:00:00Z', now)).toBe(true);
    expect(focusWindowOk('2026-11-23T09:59:59Z', now)).toBe(false);
    expect(focusWindowOk('not a date', now)).toBe(true); // isIso8601 reports it
  });
});
