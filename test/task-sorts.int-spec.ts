/**
 * FEAT-23a sorting my task lists: the sort and the manual order are the
 * caller's own, per list; one move writes one row.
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
const S = API_CONTRACT.sorts;

describe('task list sorts (FEAT-23a)', () => {
  let app: INestApplication;
  let O: TestUser; // project owner
  let M: TestUser; // member
  let X: TestUser; // stranger
  let P: string;
  let ids: string[];
  const server = () => app.getHttpServer();
  const create = async (u: TestUser, title: string, project_id?: string) => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title,
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...(project_id ? { project_id } : {}),
      });
    expect(res.body.status).toBe('success');
    return res.body.data.task_id as string;
  };
  const save = (u: TestUser, body: Record<string, unknown>) =>
    request(server()).put('/api/tasks/sorts').set(bearer(u)).send(body);
  const sorts = async (u: TestUser) => {
    const res = await request(server()).get('/api/tasks/sorts').set(bearer(u));
    expect(res.status).toBe(200);
    return res.body.data;
  };
  const ranks = async () =>
    new Map(
      (
        await q<{ task_id: string; rank: string }>(
          'SELECT task_id, rank FROM manual_rank',
        )
      ).map((r) => [r.task_id, r.rank]),
    );
  const manual = { field: 'manual', dir: 'asc' };

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'sortowner');
    M = await signupAndLogin(app, 'sortmember');
    X = await signupAndLogin(app, 'sortstranger');
  }, 60000);
  beforeEach(async () => {
    await q('DELETE FROM sort_prefs');
    await q('DELETE FROM manual_rank');
    P = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, P, M.username)).status).toBe(201);
    ids = [];
    for (const t of ['Task a', 'Task b', 'Task c', 'Task d'])
      ids.push(await create(O, t, P));
  });
  afterAll(async () => {
    await app?.close();
  });

  it('SO1 saves a sort per list, with the contract shape; needs a token', async () => {
    expect((await request(server()).get('/api/tasks/sorts')).status).toBe(401);
    expect(await sorts(O)).toEqual([]);
    const res = await save(O, { list: 'today', field: 'title', dir: 'desc' });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      [...S.fields.saved].sort(),
    );
    await save(O, { list: 'starred-everywhere', field: 'newest', dir: 'desc' });
    await save(O, { list: 'today', field: 'due', dir: 'asc' });
    expect(await sorts(O)).toEqual([
      { list: 'starred-everywhere', field: 'newest', dir: 'desc', order: [] },
      { list: 'today', field: 'due', dir: 'asc', order: [] },
    ]);
    expect(await sorts(M)).toEqual([]);
  });

  it('SO2 one move writes one row, and the order outlives another sort', async () => {
    const list = `project:${P}:up-next`;
    const [a, b, c, d] = ids;
    const first = await save(O, { list, ...manual, order: ids });
    expect(first.body.data.order).toEqual(ids);
    const before = await ranks();
    const moved = [d, a, b, c];
    expect(
      (await save(O, { list, ...manual, order: moved })).body.data.order,
    ).toEqual(moved);
    const after = await ranks();
    expect(ids.filter((i) => after.get(i) !== before.get(i))).toEqual([d]);
    await save(O, { list, field: 'due', dir: 'asc' });
    expect((await sorts(O))[0]).toEqual({
      list,
      field: 'due',
      dir: 'asc',
      order: moved,
    });
    // Undo of a first drag: no manual order again.
    await save(O, { list, field: 'due', dir: 'asc', order: [] });
    expect((await sorts(O))[0].order).toEqual([]);
  });

  it('SO3 each member has their own; the board order and rows stay', async () => {
    const list = `project:${P}:up-next`;
    const rows = () => q('SELECT * FROM task_instance_entity ORDER BY task_id');
    const before = await rows();
    await save(O, { list, ...manual, order: ids });
    await save(M, { list, ...manual, order: [...ids].reverse() });
    expect((await sorts(O))[0].order).toEqual(ids);
    expect((await sorts(M))[0].order).toEqual([...ids].reverse());
    expect(await rows()).toEqual(before);
  });

  it('SO4 leaves out what is not mine or not on the list, and duplicates', async () => {
    const own = await create(O, 'no project');
    const other = await create(X, 'private');
    const list = `project:${P}:up-next`;
    const order = [ids[1], other, own, ids[0], ids[1], 'task-missing'];
    expect((await save(O, { list, ...manual, order })).body.data.order).toEqual(
      [ids[1], ids[0]],
    );
    expect(
      (await save(O, { list: 'today', ...manual, order })).body.data.order,
    ).toEqual([ids[1], own, ids[0]]);
  });

  it('SO5 a finished task keeps its place for 30 days', async () => {
    await request(server())
      .patch(`/api/tasks/update-task-status/${ids[1]}/status/Complete`)
      .set(bearer(O));
    const body = { list: 'today', ...manual, order: ids };
    expect((await save(O, body)).body.data.order).toEqual(ids);
    await q(
      `UPDATE task_instance_entity SET "completedAt" = now() - interval '31 days' WHERE task_id = $1`,
      [ids[1]],
    );
    expect((await save(O, body)).body.data.order).toEqual([
      ids[0],
      ids[2],
      ids[3],
    ]);
  });

  it('SO6 a stranger gets 404; a bad list, field, direction or order is 400', async () => {
    const list = `project:${P}:up-next`;
    expect((await save(X, { list, ...manual })).status).toBe(404);
    expect(
      (await save(O, { list: 'project:nope:up-next', ...manual })).status,
    ).toBe(404);
    const good = { list: 'today', ...manual };
    for (const bad of [
      { ...good, list: 'tomorrow' },
      { ...good, list: `project:${P}` },
      { ...good, list: 5 },
      { ...good, field: 'colour' },
      { ...good, dir: 'up' },
      { ...good, order: 'abc' },
      { ...good, order: [1] },
      {
        ...good,
        order: Array.from({ length: S.orderMax + 1 }, (_, i) => `t${i}`),
      },
    ])
      expect((await save(O, bad)).status).toBe(400);
    expect(await sorts(O)).toEqual([]);
    // The user is the token: a user_id in the body changes nothing.
    await save(O, { ...good, user_id: M.user_id });
    expect(await sorts(M)).toEqual([]);
    expect(await sorts(O)).toHaveLength(1);
  });
});
