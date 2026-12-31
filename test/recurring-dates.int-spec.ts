/**
 * BUG-09a: recurring tasks on the owner's local days, and BUG-10: a new
 * account can rename once. The generator's clock is pinned
 * (`jest.spyOn(generator, 'now')`) to 2026-11-30 14:00 in Manila, the last
 * day of a month, so nothing depends on today's date.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { TaskGeneratorService } from '../src/task/taskGenerator.service';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

/** 2026-11-30 14:00 in Manila (UTC+8). */
const NOW = new Date('2026-11-30T06:00:00.000Z');

interface Row {
  d: string;
  due: string;
  status: string;
  deleted: boolean;
}

/** A template's instances (soft-deleted too), by date. */
const instances = (templateId: number) =>
  q<Row>(
    `SELECT "occurrenceDate"::text AS d,
            to_char(due_date, 'YYYY-MM-DD"T"HH24:MI') AS due,
            status::text AS status,
            "deletedAt" IS NOT NULL AS deleted
       FROM task_instance_entity
      WHERE "templateId" = $1
      ORDER BY "occurrenceDate", due_date`,
    [templateId],
  );

describe('recurring dates (BUG-09a) and renaming a new account (BUG-10)', () => {
  let app: INestApplication;
  let gen: TaskGeneratorService;
  let M: TestUser;
  const server = () => app.getHttpServer();

  /** A template straight into the table (no instances yet). */
  const seedTemplate = async (
    user: TestUser,
    repeat: 'Day' | 'Week' | 'Month',
    start: string,
  ) =>
    (
      await q<{ id: number }>(
        `INSERT INTO task_template_entity
           (user_id, project_id, "taskTemplate_id", title, repeat_every, start_date)
         VALUES ($1, NULL, 'TMP-seed-' || gen_random_uuid(), 'Seeded', $2, $3)
         RETURNING id`,
        [user.user_id, repeat, start],
      )
    )[0].id;

  beforeAll(async () => {
    app = await createTestApp();
    gen = app.get(TaskGeneratorService, { strict: false });
    jest.spyOn(gen, 'now').mockImplementation(() => new Date(NOW));
    M = await signupAndLogin(app, 'manila');
    const tz = await request(server())
      .patch('/api/users/me/preferences')
      .set(bearer(M))
      .send({ timeZone: 'Asia/Manila' });
    expect(tz.status).toBe(200);
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  let dailyId: number;

  it('RD1 a Day task created 30 Nov 14:00 Manila: today due 15:59Z, then through 30 Dec', async () => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(M))
      .send({
        title: 'Daily',
        priority: 'Low',
        status: 'Pending',
        isRecurring: true,
        repeat_every: 'Day',
        start_date: NOW.toISOString(),
      });
    expect(res.body.status).toBe('success');
    dailyId = res.body.data.id as number;
    const rows = await instances(dailyId);
    expect(rows).toHaveLength(31);
    expect(rows[0]).toEqual({
      d: '2026-11-30',
      due: '2026-11-30T15:59',
      status: 'Pending',
      deleted: false,
    });
    expect(rows[30].d).toBe('2026-12-30');
    expect(rows[30].due).toBe('2026-12-30T15:59');
    for (const r of rows) expect(r.due.slice(11)).toBe('15:59');

    // The API shape does not change: due 23:59 Manila, no occurrenceDate.
    const list = await request(server())
      .get(
        `/api/tasks/getTasksByUser/${M.user_id}?startDate=2026-11-29T16:00:00.000Z&endDate=2026-11-30T16:00:00.000Z`,
      )
      .set(bearer(M));
    expect(list.status).toBe(200);
    const mine = (list.body.data as Record<string, unknown>[]).filter(
      (t) => t.title === 'Daily',
    );
    expect(mine).toHaveLength(1);
    expect(mine[0].due_date).toBe('2026-11-30T15:59:00.000Z');
    expect(mine[0]).not.toHaveProperty('occurrenceDate');
  });

  it('RD2 running the generator twice adds nothing', async () => {
    await gen.run();
    const second = await gen.run();
    expect(second.created).toBe(0);
    expect(await instances(dailyId)).toHaveLength(31);
  });

  it('RD3 two runs started at once add each date once', async () => {
    const id = await seedTemplate(M, 'Day', '2026-11-01T00:00:00Z');
    await Promise.all([gen.run(), gen.run(), gen.generateForTemplate(id)]);
    const rows = await instances(id);
    expect(rows).toHaveLength(31);
    expect(new Set(rows.map((r) => r.d)).size).toBe(31);
  });

  it('RD4 a soft-deleted instance is not recreated', async () => {
    await q(
      `UPDATE task_instance_entity SET "deletedAt" = now()
        WHERE "templateId" = $1 AND "occurrenceDate" = '2026-12-02'`,
      [dailyId],
    );
    await gen.run();
    const dec2 = (await instances(dailyId)).filter((r) => r.d === '2026-12-02');
    expect(dec2).toEqual([
      {
        d: '2026-12-02',
        due: '2026-12-02T15:59',
        status: 'Pending',
        deleted: true,
      },
    ]);
  });

  it('RD5 repair: an open old-style instance moves to 23:59 Manila; completed, edited and past ones stay', async () => {
    const id = await seedTemplate(M, 'Day', '2026-11-01T00:00:00Z');
    const old = (
      task: string,
      d: string,
      due: string,
      status: 'Pending' | 'Complete' | 'Overdue',
    ) =>
      q(
        `INSERT INTO task_instance_entity
           (task_id, user_id, title, priority, status, due_date, "templateId", "occurrenceDate")
         VALUES ($1, $2, 'Seeded', 'Medium', $3, $4, $5, $6)`,
        [`generatedTask-${task}-${id}`, M.user_id, status, due, id, d],
      );
    await old('open', '2026-12-05', '2026-12-05 23:59', 'Pending');
    await old('overdue', '2026-11-30', '2026-11-30 23:59', 'Overdue');
    await old('done', '2026-12-06', '2026-12-06 23:59', 'Complete');
    await old('edited', '2026-12-07', '2026-12-07 10:00', 'Pending');
    await old('past', '2026-11-29', '2026-11-29 23:59', 'Pending');

    const r = await gen.generateForTemplate(id);
    expect(r.repaired).toBe(2);
    expect(r.created).toBe(31 - 4);
    const by = Object.fromEntries((await instances(id)).map((x) => [x.d, x]));
    expect(by['2026-12-05'].due).toBe('2026-12-05T15:59');
    expect(by['2026-11-30'].due).toBe('2026-11-30T15:59');
    expect(by['2026-12-06'].due).toBe('2026-12-06T23:59');
    expect(by['2026-12-07'].due).toBe('2026-12-07T10:00');
    expect(by['2026-11-29'].due).toBe('2026-11-29T23:59');
    // A second run repairs nothing more.
    expect((await gen.generateForTemplate(id)).repaired).toBe(0);
  });

  it('RD6 a recurring create generates for its own template only', async () => {
    const other = await seedTemplate(M, 'Day', '2026-11-01T00:00:00Z');
    const run = jest.spyOn(gen, 'run');
    const one = jest.spyOn(gen, 'generateForTemplate');
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(M))
      .send({
        title: 'Weekly',
        priority: 'Low',
        status: 'Pending',
        isRecurring: true,
        repeat_every: 'Week',
        repeat_days: ['Monday', 'Wednesday'],
        start_date: NOW.toISOString(),
      });
    expect(res.body.status).toBe('success');
    expect(run).not.toHaveBeenCalled();
    expect(one).toHaveBeenCalledTimes(1);
    expect(one).toHaveBeenCalledWith(res.body.data.id);
    run.mockRestore();
    one.mockRestore();
    expect(await instances(other)).toEqual([]);
    expect(
      (await instances(res.body.data.id as number)).map((r) => r.d),
    ).toEqual([
      '2026-11-30',
      '2026-12-02',
      '2026-12-07',
      '2026-12-09',
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
      '2026-12-23',
      '2026-12-28',
      '2026-12-30',
    ]);
  });

  it('RD7 Month on the 31st in a UTC account: 30 Nov, no 1 Dec', async () => {
    const U = await signupAndLogin(app, 'utc_month');
    const id = await seedTemplate(U, 'Month', '2026-10-31T12:00:00Z');
    await gen.generateForTemplate(id);
    expect(await instances(id)).toEqual([
      {
        d: '2026-11-30',
        due: '2026-11-30T23:59',
        status: 'Pending',
        deleted: false,
      },
      // FEAT-25: the next copy is always made, also past the window.
      {
        d: '2026-12-31',
        due: '2026-12-31T23:59',
        status: 'Pending',
        deleted: false,
      },
    ]);
  });

  it('RN1 a new account can rename once, then gets the six-month error', async () => {
    const u = await signupAndLogin(app, 'rename');
    const stamp = async () =>
      (
        await q<{ t: Date | null }>(
          `SELECT "identityChangedAt" AS t FROM users WHERE user_id = $1`,
          [u.user_id],
        )
      )[0].t;
    expect(await stamp()).toBeNull();
    const first = await request(server())
      .patch(`/api/user/update/${u.user_id}`)
      .set(bearer(u))
      .send({ fullname: 'Renamed Once' });
    expect(first.status).toBe(200);
    expect(first.body.fullname).toBe('Renamed Once');
    expect(await stamp()).not.toBeNull();
    const second = await request(server())
      .patch(`/api/user/update/${u.user_id}`)
      .set(bearer(u))
      .send({ username: 'user_rename_two' });
    expect(second.status).toBe(400);
    expect(second.body.message).toMatch(
      /^You can only update name or username once every 6 months\./,
    );
  });
});
