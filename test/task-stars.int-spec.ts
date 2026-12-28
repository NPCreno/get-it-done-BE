/**
 * FEAT-22a private stars: a star is the viewer's own (never another
 * member's), a repeating task is starred as a series, and
 * `GET /api/tasks/starred` lists every unfinished starred task I may see.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const F = API_CONTRACT.tasks.fields;
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
type Row = Record<string, any>;

describe('task stars (FEAT-22a)', () => {
  let app: INestApplication;
  let O: TestUser; // project owner
  let M: TestUser; // member
  let S: TestUser; // stranger
  let P: string;
  const server = () => app.getHttpServer();

  const create = async (
    u: TestUser,
    body: Record<string, unknown> = {},
  ): Promise<Row> => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title: 'Task',
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...body,
      });
    expect(res.body.status).toBe('success');
    return res.body.data;
  };
  const star = (u: TestUser, taskId: string, starred: unknown = true) =>
    request(server())
      .patch(`/api/tasks/${taskId}/star`)
      .set(bearer(u))
      .send({ starred });
  const starred = async (u: TestUser): Promise<Row[]> => {
    const res = await request(server())
      .get('/api/tasks/starred?tz=UTC')
      .set(bearer(u));
    expect(res.status).toBe(200);
    return res.body.data;
  };
  const board = async (u: TestUser, extra = ''): Promise<Row[]> => {
    const res = await request(server())
      .get(`/api/tasks/getTasksByProj/${P}?${ALL}${extra}`)
      .set(bearer(u));
    expect(res.status).toBe(200);
    return res.body;
  };
  const complete = (u: TestUser, taskId: string, to = 'Complete') =>
    request(server())
      .patch(`/api/tasks/update-task-status/${taskId}/status/${to}`)
      .set(bearer(u));

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'starowner');
    M = await signupAndLogin(app, 'starmember');
    S = await signupAndLogin(app, 'starstranger');
  }, 60000);
  beforeEach(async () => {
    await q('DELETE FROM task_stars');
    P = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, P, M.username)).status).toBe(201);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('ST1 stars and unstars, idempotently, with the contract shape', async () => {
    const t = await create(O, { project_id: P });
    const on = await star(O, t.task_id);
    expect(on.status).toBe(200);
    expect(Object.keys(on.body.data).sort()).toEqual([...F.starResult].sort());
    expect(on.body.data).toMatchObject({
      task_id: t.task_id,
      template_id: null,
      starred: true,
    });
    const again = await star(O, t.task_id);
    expect(again.body.data.starredAt).toBe(on.body.data.starredAt);
    expect(await q('SELECT user_id FROM task_stars')).toHaveLength(1);
    const off = await star(O, t.task_id, false);
    expect(off.body.data).toMatchObject({ starred: false, starredAt: null });
    expect((await star(O, t.task_id, false)).status).toBe(200);
    expect(await q('SELECT user_id FROM task_stars')).toHaveLength(0);
  });

  it('ST2 a star is private: another member sees the task unstarred', async () => {
    const t = await create(O, { project_id: P });
    await star(M, t.task_id);
    expect((await board(M))[0]).toMatchObject({ starred: true });
    expect((await board(O))[0]).toMatchObject({
      starred: false,
      starredAt: null,
    });
    expect((await starred(M)).map((r) => r.task_id)).toEqual([t.task_id]);
    expect(await starred(O)).toEqual([]);
    // The owner's unstar leaves the member's star alone.
    await star(O, t.task_id, false);
    expect((await board(M))[0].starred).toBe(true);
  });

  it('ST3 a stranger gets 404, a removed member loses it, a bad body is 400', async () => {
    const t = await create(O, { project_id: P });
    expect((await star(S, t.task_id)).status).toBe(404);
    expect((await star(O, 'task-missing')).status).toBe(404);
    for (const bad of ['true', 1, null, undefined])
      expect(
        (
          await request(server())
            .patch(`/api/tasks/${t.task_id}/star`)
            .set(bearer(O))
            .send({ starred: bad })
        ).status,
      ).toBe(400);
    expect((await request(server()).get('/api/tasks/starred')).status).toBe(
      401,
    );
    expect(
      (
        await request(server())
          .get('/api/tasks/starred?tz=Mars/Base')
          .set(bearer(O))
      ).status,
    ).toBe(400);
    await star(M, t.task_id);
    await q('DELETE FROM project_members WHERE project_id = $1', [P]);
    expect(await starred(M)).toEqual([]);
  });

  it('ST4 done tasks keep the star but leave the starred list', async () => {
    const t = await create(O, { project_id: P });
    await star(O, t.task_id);
    await complete(O, t.task_id);
    expect(await starred(O)).toEqual([]);
    expect((await board(O))[0].starred).toBe(true);
    await complete(O, t.task_id, 'Pending');
    expect(await starred(O)).toHaveLength(1);
  });

  it('ST5 lists own projects, then shared, then no project; no date last', async () => {
    const mine = await createProject(app, M, 'Mine');
    const loose = await create(M, { title: 'loose' });
    const shared = await create(O, { title: 'shared', project_id: P });
    const undated = await create(M, { title: 'undated', project_id: mine });
    const dated = await create(M, {
      title: 'dated',
      project_id: mine,
      due_date: '2099-01-01T00:00:00.000Z',
    });
    for (const t of [loose, shared, undated, dated]) await star(M, t.task_id);
    const rows = await starred(M);
    expect(rows.map((r) => r.title)).toEqual([
      'dated',
      'undated',
      'shared',
      'loose',
    ]);
    for (const row of rows) {
      for (const f of [...F.star, ...F.userRowExtra, ...F.sharing, 'repeat'])
        expect(row).toHaveProperty(f);
      expect(row.repeat).toBeNull();
    }
    // Deleting a project takes its tasks off the list.
    await request(server()).delete(`/api/projects/${mine}`).set(bearer(M));
    expect((await starred(M)).map((r) => r.title)).toEqual(['shared', 'loose']);
    // Deleting a task does too.
    await request(server())
      .delete(`/api/tasks/${loose.task_id}`)
      .set(bearer(M));
    expect((await starred(M)).map((r) => r.title)).toEqual(['shared']);
  });

  it('ST6 a repeating task is starred as a series and listed once', async () => {
    await create(O, {
      title: 'Daily',
      project_id: P,
      isRecurring: true,
      repeat_every: 'Day',
      start_date: new Date().toISOString(),
    });
    const copies = await board(O);
    expect(copies.length).toBeGreaterThan(20);
    const res = await star(O, copies[5].task_id);
    expect(res.body.data.template_id).toMatch(/.+/);
    expect((await board(O)).every((r) => r.starred)).toBe(true);
    expect(
      (await board(O, '&repeats=series&tz=UTC')).map((r) => r.starred),
    ).toEqual([true]);
    expect((await board(M)).some((r) => r.starred)).toBe(false);

    const rows = await starred(O);
    expect(rows).toHaveLength(1);
    expect(rows[0].repeat).toMatchObject({ every: 'Day', due_today: true });
    // Today's copy done: the series waits until tomorrow.
    await complete(O, rows[0].task_id);
    expect(await starred(O)).toEqual([]);
    // Unstarring any copy clears the series.
    await star(O, copies[9].task_id, false);
    expect((await board(O)).some((r) => r.starred)).toBe(false);
  });

  it('ST7 a star does not change the task itself', async () => {
    const t = await create(O, { project_id: P });
    const sql = `SELECT * FROM task_instance_entity WHERE task_id = $1`;
    const before = await q(sql, [t.task_id]);
    await star(O, t.task_id);
    expect(await q(sql, [t.task_id])).toEqual(before);
  });
});
