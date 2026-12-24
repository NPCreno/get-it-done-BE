/**
 * FEAT-20a global search: what each user finds (own, shared, stranger),
 * matching and ranking, one row per repeating series, deleted things left
 * out, and the query rules.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { API_CONTRACT } from '../src/common/api-contract';

const S = API_CONTRACT.search;
const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

describe('global search (FEAT-20a)', () => {
  let app: INestApplication;
  let O: TestUser; // owner
  let B: TestUser; // member
  let X: TestUser; // stranger
  let P: string; // shared project
  let PX: string; // stranger's project
  const server = () => app.getHttpServer();
  const search = (u: TestUser, query: Record<string, string>) =>
    request(server()).get('/api/search').query(query).set(bearer(u));
  const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

  const createTask = async (
    u: TestUser,
    body: Record<string, unknown>,
  ): Promise<string | undefined> => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...body,
      });
    if (res.body?.status !== 'success')
      throw new Error(`create failed: ${JSON.stringify(res.body)}`);
    return res.body.data?.task_id as string | undefined;
  };

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'srch_owner');
    B = await signupAndLogin(app, 'srch_member');
    X = await signupAndLogin(app, 'srch_stranger');
    P = await createProject(app, O, 'Kitchen remodel');
    PX = await createProject(app, X, 'Kitchen secrets');
    expect((await addMember(app, O, P, B.username)).status).toBe(201);
    await createProject(app, O, 'Garden plan');

    await createTask(O, { title: 'Buy paint', project_id: P });
    await createTask(O, {
      title: 'Call plumber',
      description: 'about the kitchen sink',
      project_id: P,
    });
    await createTask(O, { title: 'Paint', project_id: P });
    await createTask(O, { title: 'Repaint fence' });
    await createTask(X, { title: 'Paint secret room', project_id: PX });
    await createTask(B, { title: 'Paint my bike' });
    await createTask(O, {
      title: 'Water plants daily',
      isRecurring: true,
      repeat_every: 'Day',
      start_date: new Date().toISOString(),
    });
  }, 90000);

  afterAll(async () => {
    await app.close();
  });

  it('needs a token', async () => {
    expect(
      (await request(server()).get('/api/search').query({ q: 'paint' })).status,
    ).toBe(401);
  });

  it('answers the contract shape, ranked: equal, starts with, contains', async () => {
    const res = await search(O, { q: 'paint' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(Object.keys(res.body.data).sort()).toEqual(
      [...S.fields.result].sort(),
    );
    const tasks = res.body.data.tasks;
    expect(titles(tasks)).toEqual(['Paint', 'Buy paint', 'Repaint fence']);
    for (const t of tasks)
      expect(Object.keys(t).sort()).toEqual([...S.fields.task].sort());
    const inProject = tasks.find((t: any) => t.title === 'Paint');
    expect(inProject.project_id).toBe(P);
    expect(inProject.project_title).toBe('Kitchen remodel');
    expect(tasks.find((t: any) => t.title === 'Repaint fence').project_id).toBe(
      null,
    );
  });

  it("a member finds the shared project's tasks, never a stranger's", async () => {
    const b = (await search(B, { q: 'paint' })).body.data;
    expect(titles(b.tasks).sort()).toEqual(
      ['Buy paint', 'Paint', 'Paint my bike'].sort(),
    );
    const x = (await search(X, { q: 'paint' })).body.data;
    expect(titles(x.tasks)).toEqual(['Paint secret room']);
  });

  it('finds projects the viewer owns or shares, with shared set', async () => {
    const o = (await search(O, { q: 'kitchen' })).body.data;
    expect(o.projects).toEqual([
      {
        project_id: P,
        title: 'Kitchen remodel',
        color: '#3366ff',
        status: 'active',
        shared: false,
      },
    ]);
    const b = (await search(B, { q: 'KITCHEN' })).body.data;
    expect(b.projects.map((p: any) => [p.project_id, p.shared])).toEqual([
      [P, true],
    ]);
    // The description matches too, ranked after title matches.
    expect(titles(b.tasks)).toEqual(['Call plumber']);
  });

  it('every word must match, in title or description', async () => {
    const d = (await search(O, { q: 'plumber sink' })).body.data;
    expect(titles(d.tasks)).toEqual(['Call plumber']);
    expect((await search(O, { q: 'plumber garden' })).body.data.tasks).toEqual(
      [],
    );
  });

  it('a repeating series is one row', async () => {
    const n = await q<{ c: number }>(
      `SELECT count(*)::int AS c FROM task_instance_entity WHERE title = 'Water plants daily'`,
    );
    expect(n[0].c).toBeGreaterThan(1);
    const d = (await search(O, { q: 'water plants' })).body.data;
    expect(d.tasks).toHaveLength(1);
    expect(typeof d.tasks[0].template_id).toBe('string');
    expect(d.tasks[0].status).not.toBe('Complete');
  });

  it('leaves out deleted tasks and deleted projects', async () => {
    const id = await createTask(O, { title: 'Zebra stripes' });
    expect((await search(O, { q: 'zebra' })).body.data.tasks).toHaveLength(1);
    await request(server()).delete(`/api/tasks/${id}`).set(bearer(O));
    expect((await search(O, { q: 'zebra' })).body.data.tasks).toEqual([]);

    const gone = await createProject(app, O, 'Yak shaving');
    await createTask(O, { title: 'Yak task', project_id: gone });
    expect((await search(O, { q: 'yak' })).body.data.projects).toHaveLength(1);
    await request(server()).delete(`/api/projects/${gone}`).set(bearer(O));
    const d = (await search(O, { q: 'yak' })).body.data;
    expect(d.projects).toEqual([]);
    expect(d.tasks).toEqual([]);
  });

  it('wildcards are literal', async () => {
    await createTask(O, { title: '100% done' });
    expect(titles((await search(O, { q: '0%' })).body.data.tasks)).toEqual([
      '100% done',
    ]);
    expect((await search(O, { q: '__' })).body.data.tasks).toEqual([]);
  });

  it('query rules: short is empty, long and bad limits are 400, limit caps', async () => {
    const short = await search(O, { q: 'p' });
    expect(short.status).toBe(200);
    expect(short.body.data).toEqual({ query: '', tasks: [], projects: [] });
    expect((await search(O, {})).body.data.tasks).toEqual([]);

    const long = await search(O, { q: 'x'.repeat(S.queryMax + 1) });
    expect(long.status).toBe(400);
    expect(long.body.message).toBe(S.messages.queryTooLong);

    const bad = await search(O, { q: 'paint', limit: '0' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe(S.messages.badLimit);

    const one = (await search(O, { q: 'paint', limit: '1' })).body.data;
    expect(titles(one.tasks)).toEqual(['Paint']);
  });
});
