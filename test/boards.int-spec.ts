/**
 * FEAT-15a boards: manual order (PATCH /api/tasks/:id/position), moving
 * between boards (creator only, clears the assignee), board order in
 * getTasksByProj, saved filters per user and board, and FEAT-16e
 * dashboardMode in preferences.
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
const B = API_CONTRACT.boards;

describe('boards (FEAT-15a)', () => {
  let app: INestApplication;
  let O: TestUser; // owner
  let M: TestUser; // member
  let S: TestUser; // stranger
  let P: string;
  let P2: string;
  const server = () => app.getHttpServer();

  const createTask = async (
    u: TestUser,
    body: Record<string, unknown> = {},
  ): Promise<string> => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title: 'Board task',
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...body,
      });
    if (res.body?.status !== 'success')
      throw new Error(
        `create failed: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return res.body.data.task_id as string;
  };
  const move = (u: TestUser, taskId: string, body: Record<string, unknown>) =>
    request(server())
      .patch(`/api/tasks/${taskId}/position`)
      .set(bearer(u))
      .send(body);
  const order = async (u: TestUser, p: string): Promise<string[]> => {
    const res = await request(server())
      .get(`/api/tasks/getTasksByProj/${p}`)
      .set(bearer(u));
    expect(res.status).toBe(200);
    return res.body.map((r: { task_id: string }) => r.task_id);
  };
  const filters = (u: TestUser, p: string) =>
    request(server()).get(`/api/projects/${p}/filters`).set(bearer(u));
  const putFilters = (u: TestUser, p: string, body: object) =>
    request(server())
      .put(`/api/projects/${p}/filters`)
      .set(bearer(u))
      .send(body);

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'bd_owner');
    M = await signupAndLogin(app, 'bd_member');
    S = await signupAndLogin(app, 'bd_stranger');
    P = await createProject(app, O, 'Board A');
    P2 = await createProject(app, O, 'Board B');
    expect((await addMember(app, O, P, M.username)).status).toBe(201);
    expect((await addMember(app, O, P2, M.username)).status).toBe(201);
  }, 90000);

  afterAll(async () => {
    await app?.close();
  });

  it('BD1 new board: newest first, positions null; first reorder keys the board', async () => {
    const a = await createTask(O, { project_id: P, title: 'task a' });
    const b = await createTask(O, { project_id: P, title: 'task b' });
    const c = await createTask(O, { project_id: P, title: 'task c' });
    expect(await order(O, P)).toEqual([c, b, a]);
    const before = await q(
      `SELECT "task_id", "updatedAt" FROM task_instance_entity WHERE task_id = ANY($1) ORDER BY task_id`,
      [[a, b]],
    );

    // c goes right after a (the bottom)
    const res = await move(O, c, { projectId: P, beforeId: a });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(Object.keys(res.body.data).sort()).toEqual(
      [...B.fields.moved].sort(),
    );
    expect(res.body.data).toMatchObject({
      task_id: c,
      project_id: P,
      assignee_id: null,
    });
    expect(await order(O, P)).toEqual([b, a, c]);
    const keyed = await q<{ position: string | null }>(
      `SELECT "position" FROM task_instance_entity WHERE project_id = $1`,
      [P],
    );
    expect(keyed.every((r) => r.position !== null)).toBe(true);
    // renumbering leaves the other tasks' updatedAt alone
    expect(
      await q(
        `SELECT "task_id", "updatedAt" FROM task_instance_entity WHERE task_id = ANY($1) ORDER BY task_id`,
        [[a, b]],
      ),
    ).toEqual(before);

    // a to the top, then b right before c
    expect((await move(O, a, { projectId: P })).status).toBe(200);
    expect(await order(O, P)).toEqual([a, b, c]);
    expect((await move(O, b, { projectId: P, afterId: c })).status).toBe(200);
    expect(await order(O, P)).toEqual([a, b, c]);
    expect((await move(O, c, { projectId: P, afterId: a })).status).toBe(200);
    expect(await order(O, P)).toEqual([c, a, b]);

    // a task added later shows at the top (no key yet)
    const d = await createTask(O, { project_id: P, title: 'task d' });
    expect(await order(O, P)).toEqual([d, c, a, b]);
    // and Complete rows still go last
    await q(
      `UPDATE task_instance_entity SET status = 'Complete' WHERE task_id = $1`,
      [c],
    );
    expect(await order(O, P)).toEqual([d, a, b, c]);
  });

  it('BD2 a member reorders; neighbours must be on the board; stranger 404', async () => {
    const x = await createTask(O, { project_id: P, title: 'task x' });
    const ids = await order(M, P);
    expect(
      (await move(M, x, { projectId: P, beforeId: ids[ids.length - 2] }))
        .status,
    ).toBe(200);

    const other = await createTask(O, { project_id: P2, title: 'other board' });
    const bad = await move(O, x, { projectId: P, beforeId: other });
    expect([bad.status, bad.body.message]).toEqual([
      400,
      B.messages.neighbourNotOnBoard,
    ]);
    const self = await move(O, x, { projectId: P, afterId: x });
    expect(self.status).toBe(400);
    const missing = await move(O, x, { beforeId: other });
    expect(missing.status).toBe(400);

    const s = await move(S, x, { projectId: P });
    expect([s.status, s.body.message]).toEqual([404, 'Task not found']);
  });

  it('BD3 moving to another board: creator only, clears the assignee', async () => {
    const t = await createTask(O, { project_id: P, title: 'mover' });
    const asg = await request(server())
      .patch(`/api/tasks/${t}/assignee`)
      .set(bearer(O))
      .send({ assignee_id: M.user_id });
    expect(asg.status).toBe(200);

    const byMember = await move(M, t, { projectId: P2 });
    expect([byMember.status, byMember.body.message]).toEqual([
      403,
      "Only the task's creator can move it.",
    ]);

    const target = await order(O, P2);
    const res = await move(O, t, { projectId: P2, afterId: target[0] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      task_id: t,
      project_id: P2,
      assignee_id: null,
    });
    expect((await order(O, P2))[0]).toBe(t);
    expect(await order(O, P)).not.toContain(t);

    // the creator can't move into a board they can't use
    const strangers = await createProject(app, S, 'Not yours');
    const out = await move(O, t, { projectId: strangers });
    expect(out.status).toBe(404);
  });

  it('BD4 saved filters: defaults, replace, per user, validation, 404', async () => {
    const def = await filters(M, P);
    expect(def.status).toBe(200);
    expect(def.body).toEqual({
      status: 'success',
      data: {
        filters: {
          status: [],
          priority: [],
          due: [],
          assignee: 'anyone',
          q: '',
        },
        sort: 'manual',
      },
    });

    const body = {
      filters: {
        status: ['Overdue', 'Pending'],
        priority: ['High'],
        due: ['week', 'today'],
        assignee: 'me',
        q: '  report  ',
      },
      sort: 'due',
    };
    const put = await putFilters(M, P, body);
    expect(put.status).toBe(200);
    const saved = {
      filters: {
        status: ['Pending', 'Overdue'],
        priority: ['High'],
        due: ['today', 'week'],
        assignee: 'me',
        q: 'report',
      },
      sort: 'due',
    };
    expect(put.body.data).toEqual(saved);
    expect((await filters(M, P)).body.data).toEqual(saved);
    // the owner's view of the same board is untouched
    expect((await filters(O, P)).body.data.sort).toBe('manual');
    // replace, not merge
    const again = await putFilters(M, P, { ...body, sort: 'priority' });
    expect(again.body.data.sort).toBe('priority');

    for (const wrong of [
      { ...body, sort: 'title' },
      { ...body, filters: { ...body.filters, status: ['Done'] } },
      { ...body, filters: { ...body.filters, q: 'x'.repeat(B.queryMax + 1) } },
      { sort: 'manual' },
      { ...body, filters: { ...body.filters, assignee: ['me'] } },
    ])
      expect((await putFilters(M, P, wrong)).status).toBe(400);

    expect((await filters(S, P)).status).toBe(404);
    expect((await putFilters(S, P, body)).status).toBe(404);
  });

  it('BD5 dashboardMode: null by default, legacy|bulletin|null, nothing else', async () => {
    const path = '/api/users/me/preferences';
    const get = await request(server()).get(path).set(bearer(M));
    expect(get.body.data.dashboardMode).toBeNull();
    for (const mode of ['bulletin', 'legacy', null]) {
      const res = await request(server())
        .patch(path)
        .set(bearer(M))
        .send({ dashboardMode: mode });
      expect(res.status).toBe(200);
      expect(res.body.data.dashboardMode).toBe(mode);
    }
    const bad = await request(server())
      .patch(path)
      .set(bearer(M))
      .send({ dashboardMode: 'grid' });
    expect(bad.status).toBe(400);
  });
});
