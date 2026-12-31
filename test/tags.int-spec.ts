/**
 * FEAT-26 private tags: made by naming them on a task, seen only by their
 * owner, on a repeating task as a series; rename, recolor, merge, delete; the
 * open tasks of a tag and its count; one saved filter per list.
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
const C = API_CONTRACT.tags;
const M = C.messages;
const NONE = '00000000-0000-4000-8000-000000000000';
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
type Row = Record<string, any>;

describe('tags (FEAT-26)', () => {
  let app: INestApplication;
  let O: TestUser; // project owner
  let V: TestUser; // member
  let S: TestUser; // stranger
  let P: string;
  const http = (
    u: TestUser,
    method: 'get' | 'put' | 'patch' | 'post' | 'delete',
    path: string,
    body?: unknown,
  ) => {
    const r = request(app.getHttpServer())
      [method](`/api${path}`)
      .set(bearer(u));
    return body === undefined ? r : r.send(body as object);
  };
  const create = async (u: TestUser, body: Row = {}): Promise<Row> => {
    const res = await http(u, 'post', '/tasks/create', {
      title: 'Task',
      priority: 'Low',
      status: 'Pending',
      isRecurring: false,
      ...body,
    });
    expect(res.body.status).toBe('success');
    return res.body.data;
  };
  const tag = (u: TestUser, task: Row, ...tags: unknown[]) =>
    http(u, 'put', `/tasks/${task.task_id}/tags`, { tags });
  const all = async (u: TestUser) =>
    (await http(u, 'get', '/tags').expect(200)).body.data as {
      tags: Row[];
      filters: Row[];
    };
  /** name -> {id, color, count} */
  const byName = async (u: TestUser): Promise<Record<string, Row>> =>
    Object.fromEntries((await all(u)).tags.map((t) => [t.name, t]));
  const tasksOf = async (u: TestUser, id: string): Promise<Row[]> =>
    (await http(u, 'get', `/tags/${id}/tasks?tz=UTC`).expect(200)).body.data;
  const board = async (u: TestUser, extra = ''): Promise<Row[]> =>
    (
      await http(u, 'get', `/tasks/getTasksByProj/${P}?${ALL}${extra}`).expect(
        200,
      )
    ).body;
  const daily = (body: Row = {}) =>
    create(O, {
      title: 'Daily',
      project_id: P,
      isRecurring: true,
      repeat_every: 'Day',
      start_date: new Date().toISOString(),
      ...body,
    });
  const done = (task_id: string) =>
    http(
      O,
      'patch',
      `/tasks/update-task-status/${task_id}/status/Complete`,
    ).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'tagowner');
    V = await signupAndLogin(app, 'tagmember');
    S = await signupAndLogin(app, 'tagstranger');
  }, 60000);
  beforeEach(async () => {
    await q('DELETE FROM tags');
    P = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, P, V.username)).status).toBe(201);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TG1 names make tags, in the next colors, and replace what was there', async () => {
    const t = await create(O, { project_id: P });
    const res = await tag(O, t, 'errand', '#Deep  work', 'ERRAND').expect(200);
    const tags = await byName(O);
    expect(Object.keys(tags)).toEqual(['Deep work', 'errand']);
    expect(tags.errand.color).toBe(C.newColors[0]);
    expect(tags['Deep work'].color).toBe(C.newColors[1]);
    expect(res.body.data).toEqual({
      task_id: t.task_id,
      template_id: null,
      tags: [tags.errand.id, tags['Deep work'].id],
    });
    await tag(O, t, 'deep WORK', 'home').expect(200);
    expect((await board(O))[0].tags).toEqual([
      tags['Deep work'].id,
      (await byName(O)).home.id,
    ]);
    await tag(O, t).expect(200);
    expect((await board(O))[0].tags).toEqual([]);
    // Taken off every task, a tag is still mine.
    expect((await all(O)).tags.map((x) => [x.name, x.count])).toEqual([
      ['Deep work', 0],
      ['errand', 0],
      ['home', 0],
    ]);
  });

  it('TG2 a bad name, an 11th tag, a stranger and a missing task are refused', async () => {
    const t = await create(O, { project_id: P });
    for (const bad of ['', '#', 'a,b', 'x'.repeat(31), 5, null])
      expect((await tag(O, t, bad)).status).toBe(400);
    expect((await http(O, 'put', `/tasks/${t.task_id}/tags`, {})).status).toBe(
      400,
    );
    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`);
    const over = await tag(O, t, ...eleven);
    expect([over.status, over.body.message]).toEqual([400, [M.tooMany]]);
    await tag(O, t, ...eleven.slice(1)).expect(200);
    expect((await tag(S, t, 'x')).status).toBe(404);
    expect((await tag(O, { task_id: 'nope' }, 'x')).status).toBe(404);
    expect((await all(S)).tags).toEqual([]);
    await request(app.getHttpServer()).get('/api/tags').expect(401);
  });

  it('TG3 tags are private on a shared project', async () => {
    const t = await create(O, { project_id: P });
    await tag(O, t, 'mine').expect(200);
    await tag(V, t, 'mine', 'theirs').expect(200);
    const [o, v] = [await byName(O), await byName(V)];
    expect(Object.keys(o)).toEqual(['mine']);
    expect(o.mine.id).not.toBe(v.mine.id);
    expect((await board(O))[0].tags).toEqual([o.mine.id]);
    expect((await board(V))[0].tags).toEqual([v.mine.id, v.theirs.id]);
    // Someone else's tag does not exist for me.
    const id = v.theirs.id;
    for (const r of [
      http(O, 'patch', `/tags/${id}`, { name: 'x' }),
      http(O, 'delete', `/tags/${id}`),
      http(O, 'get', `/tags/${id}/tasks`),
      http(O, 'post', `/tags/${id}/merge`, { into: o.mine.id }),
      http(O, 'post', `/tags/${o.mine.id}/merge`, { into: id }),
    ])
      expect((await r).status).toBe(404);
    expect((await http(O, 'delete', '/tags/not-a-uuid')).status).toBe(400);
    // Out of the project, its tasks leave the count and the list.
    await q('DELETE FROM project_members WHERE project_id = $1', [P]);
    expect((await byName(V)).theirs.count).toBe(0);
    expect(await tasksOf(V, id)).toEqual([]);
  });

  it('TG4 POST create takes tags, for a one-off and a repeating task', async () => {
    const one = await create(O, { project_id: P, tags: ['errand', 'new one'] });
    const tags = await byName(O);
    expect((await board(O))[0].tags).toEqual([
      tags.errand.id,
      tags['new one'].id,
    ]);
    const bad = await http(O, 'post', '/tasks/create', {
      title: 'x',
      priority: 'Low',
      status: 'Pending',
      isRecurring: false,
      tags: ['a/b'],
    });
    expect(bad.status).toBe(400);
    await http(O, 'delete', `/tasks/${one.task_id}`).expect(200);
    await daily({ tags: ['errand'] });
    const rows = await board(O);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.every((r) => r.tags[0] === tags.errand.id)).toBe(true);
  });

  it('TG5 a repeating task is tagged, counted and listed once', async () => {
    await daily();
    const one = await create(O, { title: 'one', project_id: P });
    await tag(O, one, 'errand').expect(200);
    const copies = await board(O, '&repeats=series&tz=UTC');
    const copy = copies.find((r) => r.repeat) as Row;
    const res = await tag(O, copy, 'errand').expect(200);
    expect(res.body.data.template_id).toBe(copy.template_id);
    const { errand } = await byName(O);
    expect(errand.count).toBe(2);
    const rows = await tasksOf(O, errand.id);
    expect(rows.map((r) => [r.title, !!r.repeat]).sort()).toEqual([
      ['Daily', true],
      ['one', false],
    ]);
    // Today's copy done, the series goes on: still one of them.
    await done(copy.task_id);
    expect((await byName(O)).errand.count).toBe(2);
    expect(await tasksOf(O, errand.id)).toHaveLength(2);
    await done(one.task_id);
    expect((await byName(O)).errand.count).toBe(1);
    expect(await tasksOf(O, errand.id)).toHaveLength(1);
  });

  it('TG6 tags follow a task that starts or stops repeating', async () => {
    const t = await create(O, {
      project_id: P,
      due_date: new Date(Date.now() + 864e5).toISOString(),
      tags: ['errand'],
    });
    const today = new Date().toISOString().slice(0, 10);
    await http(O, 'patch', `/tasks/${t.task_id}/repeat`, {
      rrule: 'FREQ=DAILY',
      start: today,
    }).expect(200);
    const { errand } = await byName(O);
    const rows = await board(O);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.every((r) => r.tags[0] === errand.id)).toBe(true);
    await http(O, 'patch', `/tasks/${t.task_id}/repeat`, {
      rrule: null,
    }).expect(200);
    expect((await board(O)).map((r) => r.tags)).toEqual([[errand.id]]);
    expect((await byName(O)).errand.count).toBe(1);
  });

  it('TG7 renames and recolors; a taken name is 409', async () => {
    await tag(O, await create(O), 'errand', 'home').expect(200);
    const { errand } = await byName(O);
    const path = `/tags/${errand.id}`;
    const res = await http(O, 'patch', path, {
      name: ' Errands ',
      color: 'gray',
    }).expect(200);
    expect(res.body.data).toEqual({
      id: errand.id,
      name: 'Errands',
      color: 'gray',
      count: 1,
    });
    // Its own name in another case is no clash.
    await http(O, 'patch', path, { name: 'ERRANDS' }).expect(200);
    const clash = await http(O, 'patch', path, { name: 'HOME' });
    expect([clash.status, clash.body.message]).toEqual([409, M.nameTaken]);
    for (const bad of [{ name: '' }, { name: 'a/b' }, { color: 'pink' }])
      expect((await http(O, 'patch', path, bad)).status).toBe(400);
  });

  it('TG8 merges: tasks with both keep one, and filters follow', async () => {
    const [a, b, c] = [await create(O), await create(O), await create(O)];
    await tag(O, a, 'house').expect(200);
    await tag(O, b, 'house', 'home').expect(200);
    await tag(O, c, 'other').expect(200);
    const { house, home, other } = await byName(O);
    const save = (list: string, tags: string[]) =>
      http(O, 'put', '/tags/filters', { list, tags, match: 'any' }).expect(200);
    await save('today', [house.id, other.id]);
    await save('starred-everywhere', [home.id, house.id]);
    const res = await http(O, 'post', `/tags/${house.id}/merge`, {
      into: home.id,
    }).expect(200);
    expect(res.body.data).toMatchObject({ name: 'home', count: 2 });
    const now = await all(O);
    expect(now.tags.map((t) => t.name)).toEqual(['home', 'other']);
    expect(now.filters).toEqual([
      { list: 'starred-everywhere', tags: [home.id], match: 'any' },
      { list: 'today', tags: [home.id, other.id], match: 'any' },
    ]);
    const self = await http(O, 'post', `/tags/${home.id}/merge`, {
      into: home.id,
    });
    expect([self.status, self.body.message]).toEqual([400, M.mergeSelf]);
  });

  it('TG9 deletes a tag, not its tasks; its filter goes too', async () => {
    const t = await create(O, { project_id: P, tags: ['errand'] });
    const { errand } = await byName(O);
    const list = `project:${P}:up-next`;
    await http(O, 'put', '/tags/filters', {
      list,
      tags: [errand.id],
      match: 'all',
    }).expect(200);
    await http(O, 'delete', `/tags/${errand.id}`).expect(200);
    expect(await all(O)).toEqual({ tags: [], filters: [] });
    expect(await board(O)).toEqual([
      expect.objectContaining({ task_id: t.task_id, tags: [] }),
    ]);
  });

  it('TG10 saves one filter per list, only of my own tags', async () => {
    await tag(O, await create(O), 'a', 'b').expect(200);
    await tag(V, await create(V), 'v').expect(200);
    const { a, b } = await byName(O);
    const { v } = await byName(V);
    const put = (u: TestUser, body: Row) =>
      http(u, 'put', '/tags/filters', { match: 'all', ...body });
    const list = `project:${P}:board`;
    const saved = await put(O, { list, tags: [b.id, a.id, v.id, NONE] });
    expect(saved.body.data).toEqual({ list, tags: [b.id, a.id], match: 'all' });
    await put(O, { list, tags: [a.id], match: 'any' }).expect(200);
    expect((await all(O)).filters).toEqual([
      { list, tags: [a.id], match: 'any' },
    ]);
    const cleared = await put(O, { list, tags: [] });
    expect(cleared.body.data).toEqual({ list, tags: [], match: 'all' });
    expect((await all(O)).filters).toEqual([]);
    expect((await put(S, { list, tags: [] })).status).toBe(404);
    for (const bad of [
      { list: 'month', tags: [] },
      { list, tags: ['x'] },
      { list, tags: [], match: 'none' },
    ])
      expect((await put(O, bad)).status).toBe(400);
  });
});
