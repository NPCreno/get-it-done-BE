/** FEAT-27: how I left each of my tables: private, per table, checked. */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';

const filters = {
  status: 'open',
  priority: [],
  due: [],
  projects: [],
  tags: [],
  match: 'all',
};
const view = (over: Record<string, unknown> = {}) => ({
  list: 'all',
  filters,
  group: 'project',
  sort: null,
  columns: [],
  ...over,
});

describe('table views (FEAT-27)', () => {
  let app: INestApplication;
  let O: TestUser;
  let M: TestUser;
  let X: TestUser;
  let P: string;
  const server = () => app.getHttpServer();
  const save = (u: TestUser, body: object) =>
    request(server()).put('/api/table-views').set(bearer(u)).send(body);
  const all = async (u: TestUser) => {
    const res = await request(server()).get('/api/table-views').set(bearer(u));
    expect(res.status).toBe(200);
    return res.body.data;
  };

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'viewowner');
    M = await signupAndLogin(app, 'viewmember');
    X = await signupAndLogin(app, 'viewstranger');
    P = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, P, M.username)).status).toBe(201);
  }, 60000);
  beforeEach(() => queryDb(BASE_URL, API_TEST_DB, 'DELETE FROM table_views'));
  afterAll(async () => {
    await app?.close();
  });

  it('TV1 saves a view per table and replaces it; needs a token', async () => {
    expect((await request(server()).get('/api/table-views')).status).toBe(401);
    expect(await all(O)).toEqual([]);
    const mine = view({
      filters: { ...filters, status: 'all', priority: ['High'], projects: [P] },
      sort: { field: 'due', dir: 'desc' },
      columns: [
        { id: 'due', width: 200, hidden: false },
        { id: 'tags', width: null, hidden: true },
      ],
    });
    const res = await save(O, mine);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(mine);
    const one = view({ list: `project:${P}`, group: 'due' });
    expect((await save(O, one)).body.data).toEqual(one);
    expect(await all(O)).toEqual([mine, one]);
    await save(O, view());
    expect(await all(O)).toEqual([view(), one]);
  });

  it('TV2 is private; a member has their own; a stranger gets 404', async () => {
    const list = `project:${P}`;
    await save(O, view({ list, group: 'priority' }));
    expect(await all(M)).toEqual([]);
    expect((await save(M, view({ list, group: 'due' }))).status).toBe(200);
    expect((await all(O))[0].group).toBe('priority');
    expect((await save(X, view({ list }))).status).toBe(404);
    expect(await all(X)).toEqual([]);
  });

  it('TV3 refuses unknown tables and values', async () => {
    for (const list of ['today', 'project:', 'project:a:b'])
      expect((await save(O, view({ list }))).status).toBe(400);
    for (const bad of [
      { group: 'tag' },
      { sort: { field: 'done', dir: 'asc' } },
      { sort: { field: 'due', dir: 'up' } },
      { filters: { ...filters, status: 'late' } },
      { filters: { ...filters, priority: ['None'] } },
      { filters: { ...filters, tags: ['x'] } },
      { filters: { ...filters, projects: ['\u0000'] } },
      { columns: [{ id: 'nope', hidden: false }] },
      { columns: [{ id: 'due', width: 10, hidden: false }] },
      { columns: [{ id: 'due', width: 1000, hidden: false }] },
      {
        columns: [
          { id: 'due', hidden: false },
          { id: 'due', hidden: true },
        ],
      },
      { columns: undefined },
      { filters: undefined },
    ])
      expect((await save(O, view(bad))).status).toBe(400);
    expect(await all(O)).toEqual([]);
  });

  it('TV4 Done and Title cannot be hidden', async () => {
    const res = await save(
      O,
      view({
        columns: [
          { id: 'title', width: 320, hidden: true },
          { id: 'done', hidden: true },
        ],
      }),
    );
    expect(res.body.data.columns).toEqual([
      { id: 'title', width: 320, hidden: false },
      { id: 'done', width: null, hidden: false },
    ]);
  });
});
