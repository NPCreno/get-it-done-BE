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
import { TaskService } from '../src/task/task.service';
import { MAX_KEY_LENGTH } from '../src/task/task-position.service';
import { keyBetween } from '../src/task/position-key';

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

  it('BD3b projectId null takes a task out of its project: creator only', async () => {
    const mine = await createTask(O, { project_id: P, title: 'going out' });
    const theirs = await createTask(M, { project_id: P, title: 'member task' });
    await request(server())
      .patch(`/api/tasks/${mine}/assignee`)
      .set(bearer(O))
      .send({ assignee_id: M.user_id })
      .expect(200);

    const res = await move(O, mine, { projectId: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      task_id: mine,
      project_id: null,
      position: null,
      assignee_id: null,
    });
    const rows = await q(
      `SELECT "project_id", "assignee_id" FROM task_instance_entity WHERE task_id = $1`,
      [mine],
    );
    expect(rows).toEqual([{ project_id: null, assignee_id: null }]);
    expect(await order(O, P)).not.toContain(mine);

    // Again changes nothing, and it can go back.
    expect((await move(O, mine, { projectId: null })).status).toBe(200);
    expect((await move(O, mine, { projectId: P })).status).toBe(200);
    expect(await order(O, P)).toContain(mine);

    // Not the owner of a member's task, a stranger, or a missing projectId.
    expect((await move(O, theirs, { projectId: null })).status).toBe(403);
    expect((await move(S, mine, { projectId: null })).status).toBe(404);
    expect((await move(O, mine, {})).status).toBe(400);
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
  it('BD6 a repeating occurrence reorders on its board but never leaves it', async () => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(O))
      .send({
        title: 'Daily standup',
        priority: 'Low',
        status: 'Pending',
        isRecurring: true,
        repeat_every: 'Day',
        start_date: new Date().toISOString(),
        project_id: P,
      });
    expect(res.body.status).toBe('success');
    const [occ] = await q<{ task_id: string }>(
      `SELECT "task_id" FROM task_instance_entity
        WHERE "templateId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [res.body.data.id],
    );
    expect((await move(O, occ.task_id, { projectId: P })).status).toBe(200);
    const out = await move(O, occ.task_id, { projectId: P2 });
    expect([out.status, out.body.message]).toEqual([
      400,
      B.messages.recurringStaysOnBoard,
    ]);
    await expect(
      app.get(TaskService).setProject(occ.task_id, P2, O.user_id),
    ).rejects.toThrow(B.messages.recurringStaysOnBoard);
    // MCP update_task: field edits ride in the same transaction, so a
    // rejected move saves none of them.
    await expect(
      app
        .get(TaskService)
        .setProject(occ.task_id, P2, O.user_id, { title: 'Renamed standup' }),
    ).rejects.toThrow(B.messages.recurringStaysOnBoard);
    const [still] = await q<{ title: string }>(
      `SELECT "title" FROM task_instance_entity WHERE task_id = $1`,
      [occ.task_id],
    );
    expect(still.title).not.toBe('Renamed standup');
  });

  it('BD7 a project change outside the board clears the old key; reorders still work', async () => {
    const t = await createTask(O, { project_id: P, title: 'via mcp' });
    expect((await move(O, t, { projectId: P })).status).toBe(200);
    const target = await createTask(O, { project_id: P2, title: 'p2 card' });
    expect((await move(O, target, { projectId: P2 })).status).toBe(200);
    await app.get(TaskService).setProject(t, P2, O.user_id);
    const [row] = await q<{ position: string | null }>(
      `SELECT "position" FROM task_instance_entity WHERE task_id = $1`,
      [t],
    );
    expect(row.position).toBeNull();
    expect((await order(O, P2))[0]).toBe(t);
    // give the moved card the same key as a neighbour: the board respaces
    await q(
      `UPDATE task_instance_entity SET "position" =
         (SELECT "position" FROM task_instance_entity WHERE task_id = $2)
        WHERE task_id = $1`,
      [t, target],
    );
    const ids = await order(O, P2);
    const res = await move(O, ids[ids.length - 1], {
      projectId: P2,
      afterId: t,
    });
    expect(res.status).toBe(200);
  });

  it('BD8 a Complete neighbour puts an open card at the bottom of the open cards', async () => {
    const P3 = await createProject(app, O, 'Board C');
    const a = await createTask(O, { project_id: P3, title: 'task a' });
    const b = await createTask(O, { project_id: P3, title: 'task b' });
    const c = await createTask(O, { project_id: P3, title: 'task c' });
    expect(await order(O, P3)).toEqual([c, b, a]);
    expect((await move(O, a, { projectId: P3 })).status).toBe(200); // a c b
    // c is Complete; its key sits between a and b
    await q(
      `UPDATE task_instance_entity SET status = 'Complete' WHERE task_id = $1`,
      [c],
    );
    expect(await order(O, P3)).toEqual([a, b, c]);
    // drop a "before the first Complete card": bottom of the open cards
    expect((await move(O, a, { projectId: P3, afterId: c })).status).toBe(200);
    expect(await order(O, P3)).toEqual([b, a, c]);
  });

  it('BD9 a narrowing slot respaces the board instead of storing a long key', async () => {
    const P4 = await createProject(app, O, 'Board D');
    const ids: string[] = [];
    for (const t of ['task a', 'task b', 'task c'])
      ids.push(await createTask(O, { project_id: P4, title: t }));
    const [a, b, c] = ids;
    // a = '1', b = '1' + '0's + '1' (in the limit, just above a), c = 'z':
    // the midpoint of a and b is longer than the limit
    await q(
      `UPDATE task_instance_entity SET "position" = CASE task_id
          WHEN $1 THEN '1' WHEN $2 THEN $4 WHEN $3 THEN 'z' END
        WHERE task_id = ANY(ARRAY[$1, $2, $3])`,
      [a, b, c, '1' + '0'.repeat(MAX_KEY_LENGTH - 2) + '1'],
    );
    expect(await order(O, P4)).toEqual([a, b, c]);
    const res = await move(O, c, { projectId: P4, beforeId: a });
    expect(res.status).toBe(200);
    expect(await order(O, P4)).toEqual([a, c, b]);
    const keys = await q<{ position: string }>(
      `SELECT "position" FROM task_instance_entity WHERE project_id = $1`,
      [P4],
    );
    expect(keys.every((k) => k.position.length <= MAX_KEY_LENGTH)).toBe(true);
  });

  it('BD10 opposite moves between unkeyed boards both land; a deleted task is 404', async () => {
    const X = await createProject(app, O, 'Board X');
    const Y = await createProject(app, O, 'Board Y');
    const xs = [];
    const ys = [];
    for (let i = 0; i < 4; i++) {
      xs.push(await createTask(O, { project_id: X, title: `x${i}` }));
      ys.push(await createTask(O, { project_id: Y, title: `y${i}` }));
    }
    const [r1, r2] = await Promise.all([
      move(O, xs[0], { projectId: Y }),
      move(O, ys[0], { projectId: X }),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(await order(O, X)).toContain(ys[0]);
    expect(await order(O, Y)).toContain(xs[0]);

    await q(
      `UPDATE task_instance_entity SET "deletedAt" = now() WHERE task_id = $1`,
      [xs[1]],
    );
    const gone = await move(O, xs[1], { projectId: X });
    expect(gone.status).toBe(404);
  });

  it('BD11 filter search: no NUL or broken surrogate; cut by character', async () => {
    const base = {
      filters: { status: [], priority: [], due: [], assignee: 'anyone' },
      sort: 'manual',
    };
    for (const bad of ['a\u0000b', 'a\ud800', '\udc00b'])
      expect(
        (
          await putFilters(M, P, {
            ...base,
            filters: { ...base.filters, q: bad },
          })
        ).status,
      ).toBe(400);
    const emoji = '\u{1F600}'.repeat(B.queryMax);
    const ok = await putFilters(M, P, {
      ...base,
      filters: { ...base.filters, q: emoji },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.filters.q).toBe(emoji);
  });

  const keysOf = (p: string) =>
    q<{ position: string | null }>(
      `SELECT "position" FROM task_instance_entity
        WHERE project_id = $1 AND "deletedAt" IS NULL`,
      [p],
    );

  it('BD12 a card landing in an empty status group never shares a key with the other group', async () => {
    const P5 = await createProject(app, O, 'Board E');
    const P6 = await createProject(app, O, 'Board F');
    const done = await createTask(O, { project_id: P5, title: 'done one' });
    // the only card is Complete and holds the default midpoint
    await q(
      `UPDATE task_instance_entity SET status = 'Complete', "position" = $2
        WHERE task_id = $1`,
      [done, keyBetween(null, null)],
    );
    const open = await createTask(O, { project_id: P6, title: 'open one' });
    expect((await move(O, open, { projectId: P5 })).status).toBe(200);
    const keys = (await keysOf(P5)).map((k) => k.position);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('BD13 an oversized key already on the board is repaired by the next move', async () => {
    const P7 = await createProject(app, O, 'Board G');
    const ids: string[] = [];
    for (const t of ['task a', 'task b', 'task c'])
      ids.push(await createTask(O, { project_id: P7, title: t }));
    const [a, b, c] = ids;
    // b holds a valid key over the limit; the slot b..c gives a short key
    await q(
      `UPDATE task_instance_entity SET "position" = CASE task_id
          WHEN $1 THEN '1' WHEN $2 THEN $4 WHEN $3 THEN 'z' END
        WHERE task_id = ANY(ARRAY[$1, $2, $3])`,
      [a, b, c, 'V' + '0'.repeat(MAX_KEY_LENGTH + 8) + '1'],
    );
    expect((await move(O, a, { projectId: P7, beforeId: b })).status).toBe(200);
    expect(await order(O, P7)).toEqual([b, a, c]);
    const keys = await keysOf(P7);
    expect(keys.every((k) => k.position!.length <= MAX_KEY_LENGTH)).toBe(true);
  });

  it('BD14 a reorder that respaces the board and a member removal on it both finish', async () => {
    for (let round = 0; round < 3; round++) {
      const R = await createProject(app, O, `Board R${round}`);
      expect((await addMember(app, O, R, M.username)).status).toBe(201);
      const mine: string[] = [];
      for (let i = 0; i < 4; i++) {
        mine.push(await createTask(M, { project_id: R, title: `m${i}` }));
        await createTask(O, { project_id: R, title: `o${i}` });
      }
      // unkeyed board: the reorder keys every row while the removal
      // reassigns the member's rows
      const [moved, removed] = await Promise.all([
        move(M, mine[0], { projectId: R, beforeId: mine[3] }),
        request(server())
          .delete(`/api/chat/projects/${R}/members/${M.user_id}`)
          .set(bearer(O)),
      ]);
      expect([200, 404]).toContain(moved.status); // 404 if removal won
      expect(removed.status).toBeLessThan(300);
    }
  });
});
