/**
 * FEAT-25: more repeat options. The clock is pinned to Thu 2026-12-31 10:00 in
 * Manila, the day of the design's examples.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { TaskGeneratorService } from '../src/task/taskGenerator.service';
import { TaskSeriesService } from '../src/task/task-series.service';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const NOW = new Date('2026-12-31T02:00:00.000Z');
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z&repeats=series';
type Row = Record<string, any>;

describe('repeat options (FEAT-25)', () => {
  let app: INestApplication;
  let gen: TaskGeneratorService;
  let owner: TestUser;
  let member: TestUser;
  let projectId: string;
  let clock = NOW;
  const http = () => request(app.getHttpServer());

  const create = async (title: string, body: Row, project = projectId) => {
    const res = await http()
      .post('/api/tasks/create')
      .set(bearer(owner))
      .send({
        title,
        priority: 'Low',
        status: 'Pending',
        project_id: project,
        ...body,
      });
    return res;
  };
  const repeating = (title: string, rrule: string, start: string) =>
    create(title, { isRecurring: true, repeat: { rrule, start } });
  const copies = (title: string) =>
    q<{ task_id: string; date: string; status: string; due: string }>(
      `SELECT task_id, to_char("occurrenceDate", 'YYYY-MM-DD') AS date, status,
              to_char(due_date, 'YYYY-MM-DD HH24:MI') AS due
         FROM task_instance_entity WHERE title = $1 AND "deletedAt" IS NULL
        ORDER BY "occurrenceDate" NULLS FIRST, due_date`,
      [title],
    );
  const dates = async (title: string) =>
    (await copies(title)).map((c) => c.date);
  const row = async (title: string): Promise<Row | undefined> => {
    const res = await http()
      .get(`/api/tasks/getTasksByProj/${projectId}?${ALL}`)
      .set(bearer(owner));
    return (res.body as Row[]).find((t) => t.title === title);
  };
  const setRepeat = (id: string, body: Row, as = owner) =>
    http().patch(`/api/tasks/${id}/repeat`).set(bearer(as)).send(body);
  const getRepeat = (id: string, as = owner) =>
    http().get(`/api/tasks/${id}/repeat`).set(bearer(as));
  const finish = (id: string) =>
    http()
      .patch(`/api/tasks/update-task-status/${id}/status/Complete`)
      .set(bearer(owner))
      .expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    gen = app.get(TaskGeneratorService, { strict: false });
    const series = app.get(TaskSeriesService, { strict: false });
    jest.spyOn(gen, 'now').mockImplementation(() => new Date(clock));
    jest.spyOn(series, 'now').mockImplementation(() => new Date(clock));
    owner = await signupAndLogin(app, 'repeato');
    member = await signupAndLogin(app, 'repeatm');
    await http()
      .patch('/api/users/me/preferences')
      .set(bearer(owner))
      .send({ timeZone: 'Asia/Manila' })
      .expect(200);
    projectId = await createProject(app, owner, 'Repeat project');
    await addMember(app, owner, projectId, member.username);
  }, 60000);
  beforeEach(() => {
    clock = NOW;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('every 2 weeks on Mon and Thu from a Saturday starts on the Monday', async () => {
    const rrule = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH';
    const res = await repeating('Team sync', rrule, '2027-01-04');
    expect(res.body.status).toBe('success');
    expect(await dates('Team sync')).toEqual([
      '2027-01-04',
      '2027-01-07',
      '2027-01-18',
      '2027-01-21',
    ]);
    const r = (await row('Team sync'))!.repeat;
    expect(r).toMatchObject({
      rrule,
      progress: null,
      every: 'Week',
      days: ['Monday', 'Thursday'],
      next_date: '2027-01-04',
    });
  });

  it('a yearly task has its next copy although it is past the window', async () => {
    await repeating(
      'Insurance',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3',
      '2026-12-31',
    );
    expect(await dates('Insurance')).toEqual(['2027-03-03']);
    await gen.run();
    expect(await dates('Insurance')).toEqual(['2027-03-03']);
    expect((await row('Insurance'))!.repeat.next_date).toBe('2027-03-03');
    // Removing only that one brings the year after.
    const [c] = await copies('Insurance');
    await http().delete(`/api/tasks/${c.task_id}`).set(bearer(owner));
    await gen.run();
    expect(await dates('Insurance')).toEqual(['2028-03-03']);
  });

  it('after 3 times: progress, no 4th copy, then the finished row', async () => {
    await repeating('Water', 'FREQ=DAILY;COUNT=3', '2026-12-31');
    const all = await copies('Water');
    expect(all.map((c) => c.date)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect((await row('Water'))!.repeat.progress).toEqual({
      done: 0,
      total: 3,
    });
    for (const c of all) await finish(c.task_id);
    expect((await row('Water'))!.repeat.progress).toEqual({
      done: 3,
      total: 3,
    });
    // Two weeks later it is still listed, as its last done copy.
    clock = new Date('2027-01-16T02:00:00.000Z');
    await gen.run();
    expect(await row('Water')).toMatchObject({
      task_id: all[2].task_id,
      status: 'Complete',
      repeat: { due_today: false, next_date: null, progress: { done: 3 } },
    });
  });

  it('a changed schedule keeps past and done copies, and today once it is done', async () => {
    clock = new Date('2026-12-29T02:00:00.000Z');
    await repeating('Sweep', 'FREQ=DAILY', '2026-12-29');
    clock = NOW;
    const before = await copies('Sweep');
    await finish(before[2].task_id); // today, the 31st
    const state = (await getRepeat(before[3].task_id).expect(200)).body.data;
    expect(state).toMatchObject({
      rrule: 'FREQ=DAILY',
      done: 1,
      min_start: '2027-01-01',
      date: '2027-01-01',
      can_edit: true,
    });
    const res = await setRepeat(before[3].task_id, {
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      start: '2026-12-31',
    }).expect(200);
    expect(res.body.data).toMatchObject({
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      start: '2027-01-01',
      done: 1,
    });
    const after = await copies('Sweep');
    expect(after.map((c) => c.date)).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-04',
      '2027-01-11',
      '2027-01-18',
      '2027-01-25',
    ]);
    // The copy that was edited is the first of the new schedule, due that day.
    expect(after[3]).toMatchObject({
      task_id: before[3].task_id,
      due: '2027-01-04 15:59',
    });
    // Back to daily: the days removed by the change come back.
    await setRepeat(after[3].task_id, {
      rrule: 'FREQ=DAILY',
      start: '2027-01-01',
    }).expect(200);
    expect((await dates('Sweep')).slice(2, 6)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });

  it('moving the edited copy later leaves no copies in the gap', async () => {
    await repeating('Moved', 'FREQ=DAILY', '2026-12-31');
    const id = (await copies('Moved'))[2].task_id;
    const res = await setRepeat(id, {
      rrule: 'FREQ=DAILY',
      start: '2027-01-05',
    }).expect(200);
    expect(res.body.data.start).toBe('2027-01-05');
    // The days before the edited one (Jan 2) stay as they are.
    expect((await dates('Moved')).slice(0, 4)).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-05',
      '2027-01-06',
    ]);
  });

  it('changing "after N" counts what is done; lowering it to that finishes the task', async () => {
    await repeating('Physio', 'FREQ=DAILY;COUNT=6', '2026-12-31');
    const all = await copies('Physio');
    for (const c of all.slice(0, 2)) await finish(c.task_id);
    clock = new Date('2027-01-02T02:00:00.000Z');
    const change = (rrule: string, start = '2027-01-02') =>
      setRepeat(all[2].task_id, { rrule, start }).expect(200);
    let res = await change('FREQ=DAILY;INTERVAL=2;COUNT=5');
    expect(res.body.data).toMatchObject({ counted: 2, done: 2 });
    expect((await dates('Physio')).slice(2)).toEqual([
      '2027-01-02',
      '2027-01-04',
      '2027-01-06',
    ]);
    expect((await row('Physio'))!.repeat.progress).toEqual({
      done: 2,
      total: 5,
    });
    res = await change('FREQ=DAILY;INTERVAL=2;COUNT=2');
    expect(res.body.data).toMatchObject({ counted: 2 });
    expect(await dates('Physio')).toEqual(['2026-12-31', '2027-01-01']);
    expect((await row('Physio'))!.repeat.progress).toEqual({
      done: 2,
      total: 2,
    });
  });

  it('a one-off task starts repeating and keeps its due time', async () => {
    const res = await create('Rent', {
      isRecurring: false,
      due_date: '2027-01-31T09:00:00.000Z',
    });
    const id = res.body.data.task_id;
    await http()
      .patch(`/api/tasks/${id}/star`)
      .set(bearer(owner))
      .send({ starred: true })
      .expect(200);
    expect((await getRepeat(id)).body.data).toMatchObject({
      template_id: null,
      rrule: null,
      min_start: '2026-12-31',
      date: null,
    });
    await setRepeat(id, {
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1',
      start: '2027-01-31',
    }).expect(200);
    const all = await copies('Rent');
    expect(all[0]).toMatchObject({
      task_id: id,
      date: '2027-01-31',
      due: '2027-01-31 09:00',
    });
    // The star goes to the series, and back to the task when it stops.
    expect((await row('Rent'))!.starred).toBe(true);
    await setRepeat(id, { rrule: null }).expect(200);
    expect(await row('Rent')).toMatchObject({ starred: true, repeat: null });
  });

  it('every copy has the priority the task was made with', async () => {
    const priorities = async (title: string) => [
      ...new Set(
        (
          await q<{ priority: string }>(
            `SELECT priority::text FROM task_instance_entity WHERE title = $1`,
            [title],
          )
        ).map((t) => t.priority),
      ),
    ];
    await repeating('Low one', 'FREQ=DAILY', '2026-12-31');
    expect(await priorities('Low one')).toEqual(['Low']);
    // A one-off task that starts repeating passes its own on.
    const id = (
      await create('High one', { priority: 'High', isRecurring: false })
    ).body.data.task_id;
    await setRepeat(id, { rrule: 'FREQ=DAILY', start: '2026-12-31' }).expect(
      200,
    );
    expect((await copies('High one')).length).toBeGreaterThan(5);
    expect(await priorities('High one')).toEqual(['High']);
    // A template from before the column still makes Medium copies.
    await repeating('Old one', 'FREQ=WEEKLY;BYDAY=TH', '2026-12-31');
    await q(
      `UPDATE task_template_entity SET priority = NULL WHERE title = 'Old one'`,
    );
    await q(`DELETE FROM task_instance_entity WHERE title = 'Old one'`);
    await gen.run();
    expect(await priorities('Old one')).toEqual(['Medium']);
  });

  it('Never makes it a one-off task again and keeps the done ones', async () => {
    await repeating('Read', 'FREQ=DAILY', '2026-12-31');
    const all = await copies('Read');
    await finish(all[0].task_id);
    const res = await setRepeat(all[1].task_id, { rrule: null }).expect(200);
    expect(res.body.data.template_id).toBeNull();
    const left = await copies('Read');
    expect(left.map((c) => c.task_id).sort()).toEqual(
      [all[0].task_id, all[1].task_id].sort(),
    );
    await gen.run();
    expect(await copies('Read')).toHaveLength(2);
  });

  it('refuses a bad rule, an empty schedule, a done task and a member', async () => {
    const id = (await create('Plain', { isRecurring: false })).body.data
      .task_id;
    const good = { rrule: 'FREQ=DAILY', start: '2026-12-31' };
    await setRepeat(id, { ...good, rrule: 'FREQ=HOURLY' }).expect(400);
    await setRepeat(id, { ...good, start: '31-12-2026' }).expect(400);
    await setRepeat(id, { ...good, rrule: 'FREQ=DAILY;UNTIL=20261228' }).expect(
      400,
    );
    await setRepeat(id, good, member).expect(403);
    expect((await getRepeat(id, member).expect(200)).body.data.can_edit).toBe(
      false,
    );
    const stranger = await signupAndLogin(app, 'repeats');
    await getRepeat(id, stranger).expect(404);
    await finish(id);
    await setRepeat(id, good).expect(400);
  });
});
