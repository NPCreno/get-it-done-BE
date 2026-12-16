/**
 * BUG-10 (direction B): `getTasksByProj?repeats=series` shows one row per
 * repeating task instead of 31 copies. Clocks pinned to 2026-12-16 10:00 in
 * Manila (generator and series service).
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { TaskGeneratorService } from '../src/task/taskGenerator.service';
import { TaskSeriesService } from '../src/task/task-series.service';
import { createProject } from './chat-fixtures';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

/** 2026-12-16 10:00 in Manila (UTC+8). */
const NOW = new Date('2026-12-16T02:00:00.000Z');
/** Mon 14 Dec 10:00 in Manila: when the daily task is made. */
const MON = new Date('2026-12-14T02:00:00.000Z');
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';

type Row = Record<string, any>;

describe('recurring series on the project page (BUG-10)', () => {
  let app: INestApplication;
  let M: TestUser;
  let projectId: string;
  const server = () => app.getHttpServer();

  const list = async (extra = '') =>
    request(server())
      .get(`/api/tasks/getTasksByProj/${projectId}?${ALL}${extra}`)
      .set(bearer(M));

  const createTask = (body: Record<string, unknown>) =>
    request(server())
      .post('/api/tasks/create')
      .set(bearer(M))
      .send({
        priority: 'Low',
        status: 'Pending',
        project_id: projectId,
        ...body,
      });

  beforeAll(async () => {
    app = await createTestApp();
    const gen = app.get(TaskGeneratorService, { strict: false });
    const series = app.get(TaskSeriesService, { strict: false });
    let clock = MON;
    jest.spyOn(gen, 'now').mockImplementation(() => new Date(clock));
    jest.spyOn(series, 'now').mockImplementation(() => new Date(clock));
    M = await signupAndLogin(app, 'series');
    await request(server())
      .patch('/api/users/me/preferences')
      .set(bearer(M))
      .send({ timeZone: 'Asia/Manila' })
      .expect(200);
    projectId = await createProject(app, M, 'Home tasks');

    expect(
      (await createTask({ title: 'Fix leaking tap', isRecurring: false })).body
        .status,
    ).toBe('success');
    expect(
      (
        await createTask({
          title: 'Sweep floor',
          isRecurring: true,
          repeat_every: 'Day',
          start_date: MON.toISOString(),
        })
      ).body.status,
    ).toBe('success');
    // Two days pass without ticking: the 14th and 15th are missed.
    clock = NOW;
    expect(
      (
        await createTask({
          title: 'Water plants',
          isRecurring: true,
          repeat_every: 'Week',
          repeat_days: ['Monday', 'Thursday'],
          start_date: NOW.toISOString(),
        })
      ).body.status,
    ).toBe('success');
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('S1 without repeats the list keeps every copy and its old shape', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    const sweeps = (res.body as Row[]).filter((t) => t.title === 'Sweep floor');
    expect(sweeps.length).toBeGreaterThan(20);
    expect(res.body[0]).not.toHaveProperty('repeat');
    expect(res.body[0]).not.toHaveProperty('template_id');
  });

  it('S2 repeats=series: one row per series, today first, then next date', async () => {
    const res = await list('&repeats=series');
    expect(res.status).toBe(200);
    const rows = res.body as Row[];
    expect(rows.map((t) => t.title)).toEqual([
      'Fix leaking tap',
      'Sweep floor',
      'Water plants',
    ]);
    expect(rows[0]).toMatchObject({ template_id: null, repeat: null });
    const sweep = rows[1];
    expect(sweep.template_id).toMatch(/.+/);
    expect(sweep.repeat).toMatchObject({
      template_id: sweep.template_id,
      every: 'Day',
      days: null,
      occurrence_date: '2026-12-16',
      due_today: true,
      done_today: false,
      next_date: '2026-12-17',
    });
    // Started Mon 14 Dec: the 14th and 15th are open, so missed.
    expect(sweep.repeat.missed.map((m: Row) => m.date)).toEqual([
      '2026-12-14',
      '2026-12-15',
    ]);
    expect(rows[2].repeat).toMatchObject({
      every: 'Week',
      days: ['Monday', 'Thursday'],
      occurrence_date: '2026-12-17',
      due_today: false,
      next_date: '2026-12-17',
      missed: [],
    });
  });

  it('S3 ticking today keeps the row, marked done today', async () => {
    const before = (await list('&repeats=series')).body as Row[];
    const sweep = before.find((t) => t.title === 'Sweep floor')!;
    await request(server())
      .patch(`/api/tasks/update-task-status/${sweep.task_id}/status/Complete`)
      .set(bearer(M));
    const after = (await list('&repeats=series')).body as Row[];
    const again = after.find((t) => t.title === 'Sweep floor')!;
    expect(again.task_id).toBe(sweep.task_id);
    expect(again.repeat).toMatchObject({ due_today: true, done_today: true });
    expect(after.map((t) => t.title)).toEqual([
      'Fix leaking tap',
      'Sweep floor',
      'Water plants',
    ]);
  });

  it('S4 skipping a missed day (delete that copy) drops it from missed', async () => {
    const sweep = ((await list('&repeats=series')).body as Row[]).find(
      (t) => t.title === 'Sweep floor',
    )!;
    const first = sweep.repeat.missed[0];
    await request(server())
      .delete(`/api/tasks/${first.task_id}`)
      .set(bearer(M));
    const again = ((await list('&repeats=series')).body as Row[]).find(
      (t) => t.title === 'Sweep floor',
    )!;
    expect(again.repeat.missed.map((m: Row) => m.date)).toEqual(['2026-12-15']);
  });

  it('S5 deleting the series leaves its done copies as plain rows', async () => {
    const sweep = ((await list('&repeats=series')).body as Row[]).find(
      (t) => t.title === 'Sweep floor',
    )!;
    await request(server())
      .delete(`/api/tasks/deleteRecurringTasks/${sweep.template_id}`)
      .set(bearer(M));
    const rows = (await list('&repeats=series')).body as Row[];
    const sweeps = rows.filter((t) => t.title === 'Sweep floor');
    expect(sweeps.every((t) => t.repeat === null)).toBe(true);
    const live = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM task_instance_entity
        WHERE title = 'Sweep floor' AND "deletedAt" IS NULL AND status = 'Pending'`,
    );
    expect(live[0].n).toBe(0);
  });

  it('S6 rejects an unknown repeats value and a bad tz', async () => {
    expect((await list('&repeats=all')).status).toBe(400);
    expect((await list('&repeats=series&tz=Nowhere/City')).status).toBe(400);
  });
});
