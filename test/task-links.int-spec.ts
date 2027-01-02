/**
 * FEAT-32 links between tasks through the real app: who may make and remove
 * them, never a circle, what a row says (also of a task its viewer can't
 * open, or one in the trash), the notification when the last one is done, the
 * picker, and a repeating task's own copy.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
const L = API_CONTRACT.links;
type Row = Record<string, any>;

describe('links between tasks (FEAT-32)', () => {
  let app: INestApplication;
  let O: TestUser;
  let A: TestUser;
  let S: TestUser;
  let P: string;
  let Q: string;
  const http = () => request(app.getHttpServer());

  const create = async (
    u: TestUser,
    title: string,
    extra: Row = {},
  ): Promise<string> => {
    const name = `${title} ${randomUUID().slice(0, 8)}`;
    const res = await http()
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title: name,
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        project_id: P,
        ...extra,
      });
    expect(res.body.status).toBe('success');
    const [row] = await q(
      `SELECT task_id FROM task_instance_entity WHERE title = $1 ORDER BY "occurrenceDate" LIMIT 1`,
      [name],
    );
    return row.task_id;
  };
  const post = (u: TestUser, path: string, body: Row) =>
    http().post(`/api/task-links${path}`).set(bearer(u)).send(body);
  const link = (u: TestUser, ...pairs: [string, string][]) =>
    post(u, '', { links: pairs.map(([before, after]) => ({ before, after })) });
  const linked = async (u: TestUser, ...pairs: [string, string][]) => {
    const res = await link(u, ...pairs);
    expect(res.status).toBe(201);
    return res.body.data.links as Row[];
  };
  const rowOf = async (u: TestUser, task: string, project = P) =>
    (
      await http()
        .get(`/api/tasks/getTasksByProj/${project}?${ALL}`)
        .set(bearer(u))
    ).body.find((t: Row) => t.task_id === task) as Row;
  const status = (u: TestUser, task: string, s: string) =>
    http()
      .patch(`/api/tasks/update-task-status/${task}/status/${s}`)
      .set(bearer(u));
  const ready = async (u: TestUser) =>
    (
      await http().get('/api/notifications?limit=50').set(bearer(u))
    ).body.data.items.filter((n: Row) => n.type === 'ready') as Row[];
  const assign = (task: string, u: TestUser) =>
    q(`UPDATE task_instance_entity SET assignee_id = $2 WHERE task_id = $1`, [
      task,
      u.user_id,
    ]);

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'linkowner');
    A = await signupAndLogin(app, 'linkana');
    S = await signupAndLogin(app, 'linkstranger');
  }, 60000);
  beforeEach(async () => {
    P = await createProject(app, O, 'Launch');
    Q = await createProject(app, O, 'Secret');
    expect((await addMember(app, O, P, A.username)).status).toBe(201);
    await q(`DELETE FROM notifications WHERE type = 'ready'`);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TL1 a link shows on both rows in the contract shape; twice is one', async () => {
    const [a, b, c] = [
      await create(O, 'a'),
      await create(O, 'b'),
      await create(O, 'c'),
    ];
    expect((await rowOf(O, a)).links).toBeNull();
    const made = await linked(A, [a, b]);
    expect(Object.keys(made[0]).sort()).toEqual([...L.fields.link].sort());
    expect(await linked(O, [a, b])).toEqual([]);
    const row = await rowOf(O, b);
    expect(Object.keys(row.links).sort()).toEqual([...L.fields.summary].sort());
    expect(Object.keys(row.links.after[0]).sort()).toEqual(
      [...L.fields.linked].sort(),
    );
    expect(row.links).toMatchObject({
      after: [{ id: made[0].id, task_id: a, done: false, trashed: false }],
      before: [],
      ready_at: null,
    });
    expect((await rowOf(A, a)).links.before[0].task_id).toBe(b);
    expect((await rowOf(O, c)).links).toBeNull();
  });

  it('TL2 strangers and bad input are refused, and then nothing is kept', async () => {
    const [a, b] = [await create(O, 'a'), await create(O, 'b')];
    const mine = await create(S, 's', { project_id: undefined });
    expect((await link(S, [a, b])).status).toBe(404);
    expect((await link(S, [mine, b])).status).toBe(404);
    expect((await link(O, [a, b], [a, mine])).status).toBe(404);
    expect((await link(O, [a, a])).status).toBe(400);
    expect((await link(O)).status).toBe(400);
    expect((await rowOf(O, b)).links).toBeNull();
    const [l] = await linked(O, [a, b]);
    expect((await post(S, '/remove', { ids: [l.id] })).body.data.ids).toEqual(
      [],
    );
    expect((await rowOf(O, b)).links).not.toBeNull();
    expect((await post(S, '/choices', { tasks: [a] })).status).toBe(404);
  });

  it('TL3 never a circle, however long, also within one request or with the two at once', async () => {
    const [a, b, c] = [
      await create(O, 'a'),
      await create(O, 'b'),
      await create(O, 'c'),
    ];
    await linked(O, [a, b], [b, c]);
    const res = await link(O, [c, a]);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(
      /^This would make a circle\. c \S+ already comes after a \S+\. Nothing was changed\.$/,
    );
    const [x, y] = [await create(O, 'x'), await create(O, 'y')];
    expect((await link(O, [x, y], [y, x])).status).toBe(409);
    expect((await rowOf(O, x)).links).toBeNull();
    const both = await Promise.all([link(O, [x, y]), link(A, [y, x])]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('TL4 removed, and brought back by an undo; not once it would make a circle', async () => {
    const [a, b] = [await create(O, 'a'), await create(O, 'b')];
    const [l] = await linked(O, [a, b]);
    expect((await post(A, '/remove', { ids: [l.id] })).body.data.ids).toEqual([
      l.id,
    ]);
    expect((await rowOf(O, b)).links).toBeNull();
    expect((await post(S, '/restore', { ids: [l.id] })).status).toBe(404);
    expect((await post(A, '/restore', { ids: [l.id] })).status).toBe(200);
    expect((await rowOf(O, b)).links.after).toHaveLength(1);
    await post(A, '/remove', { ids: [l.id] });
    await linked(O, [b, a]);
    expect((await post(A, '/restore', { ids: [l.id] })).status).toBe(409);
    await q(
      `UPDATE task_links SET removed_at = now() - interval '11 minutes' WHERE id = $1`,
      [l.id],
    );
    expect((await post(A, '/restore', { ids: [l.id] })).status).toBe(404);
  });

  it("TL5 a task the viewer can't open is only that: no title, project or date", async () => {
    const secret = await create(O, 'Hidden plan', { project_id: Q });
    const b = await create(O, 'b');
    const [l] = await linked(O, [secret, b]);
    const res = (await rowOf(A, b)).links;
    expect(res.after).toEqual([
      {
        id: l.id,
        task_id: null,
        title: null,
        due_date: null,
        project_id: null,
        project_title: null,
        done: false,
        trashed: false,
      },
    ]);
    expect(JSON.stringify(res)).not.toContain('Secret');
    expect((await rowOf(O, b)).links.after[0]).toMatchObject({
      task_id: secret,
      project_title: 'Secret',
    });
    // In the trash it's a name for those who may open it, nothing for the rest.
    await http().delete(`/api/tasks/${secret}`).set(bearer(O));
    expect((await rowOf(A, b)).links.after).toEqual([]);
    // She may use `b`, so she may take its link away.
    expect((await post(A, '/remove', { ids: [l.id] })).body.data.ids).toEqual([
      l.id,
    ]);
  });

  it('TL6 the last one done: ready, and its person hears it once', async () => {
    const [a, b, c] = [
      await create(O, 'a'),
      await create(O, 'b'),
      await create(O, 'c'),
    ];
    await assign(c, A);
    await linked(O, [a, c], [b, c]);
    await status(O, a, 'Complete');
    expect((await rowOf(A, c)).links).toMatchObject({
      ready_at: null,
      after: [{ task_id: b }, { task_id: a, done: true }],
    });
    expect(await ready(A)).toEqual([]);
    await status(O, b, 'Complete');
    expect(
      Date.now() - Date.parse((await rowOf(A, c)).links.ready_at),
    ).toBeLessThan(60000);
    const [n] = await ready(A);
    expect(n.title).toMatch(/^c \S+ is ready to start$/);
    expect(n.message).toMatch(new RegExp(`^${O.username} finished b \\S+\\.$`));
    expect(n.actionTarget).toBe(`/projects/${P}?task=${c}`);
    expect(await ready(O)).toEqual([]);
    // Taken back and done again is still one.
    await status(O, b, 'Pending');
    expect(await ready(A)).toEqual([]);
    expect((await rowOf(A, c)).links.ready_at).toBeNull();
    await status(O, b, 'Complete');
    expect(await ready(A)).toHaveLength(1);
  });

  it('TL7 no news for who finished it, for a done task, or a title they may not see', async () => {
    const [a, b] = [await create(O, 'a'), await create(O, 'b')];
    const secret = await create(O, 'Hidden plan', { project_id: Q });
    await assign(b, A);
    await linked(O, [a, b]);
    await status(A, a, 'Complete');
    expect(await ready(A)).toEqual([]);
    await linked(O, [secret, b]);
    await status(O, secret, 'Complete');
    const [n] = await ready(A);
    expect(n.message).toBe(
      'The task in another project it waited for is done.',
    );
    await q(`DELETE FROM notifications WHERE type = 'ready'`);
    await status(O, secret, 'Pending');
    // A task that waits can be done anyway; its links stay.
    await status(A, b, 'Complete');
    expect((await rowOf(O, b)).links.after).toHaveLength(2);
    await status(O, secret, 'Complete');
    expect(await ready(A)).toEqual([]);
  });

  it('TL8 in the trash it blocks nothing; restored, it does again', async () => {
    const [a, b] = [await create(O, 'a'), await create(O, 'b')];
    await linked(O, [a, b]);
    const trash = (await http().delete(`/api/tasks/${a}`).set(bearer(O))).body
      .data?.trash_id;
    expect(trash).toBeTruthy();
    expect((await rowOf(O, b)).links).toMatchObject({
      after: [{ task_id: a, trashed: true }],
      ready_at: null,
    });
    await http().post(`/api/trash/${trash}/restore`).set(bearer(O));
    expect((await rowOf(O, b)).links.after[0].trashed).toBe(false);
  });

  it("TL9 a repeating task's link is its copy's; the next starts free", async () => {
    const day = await create(O, 'weekly', {
      isRecurring: true,
      repeat_every: 'Day',
      repeat_days: [],
      start_date: new Date().toISOString(),
    });
    const a = await create(O, 'a');
    await linked(O, [a, day]);
    const rows = await q(
      `SELECT l.after_id FROM task_links l WHERE l.before_id = $1`,
      [a],
    );
    expect(rows).toEqual([{ after_id: day }]);
    const res = await post(O, '/choices', { tasks: [a], q: 'weekly' });
    expect(res.body.data.tasks).toHaveLength(1);
  });

  it('TL10 the picker: this project first, circles marked, search everywhere I may go', async () => {
    const [a, b, c] = [
      await create(O, 'alpha'),
      await create(O, 'beta'),
      await create(O, 'gamma'),
    ];
    const secret = await create(O, 'alpha secret', { project_id: Q });
    const done = await create(O, 'done');
    await status(O, done, 'Complete');
    await linked(O, [a, b], [b, c]);
    const near = (await post(A, '/choices', { tasks: [b] })).body.data
      .tasks as Row[];
    expect(Object.keys(near[0]).sort()).toEqual([...L.fields.choice].sort());
    expect(near.map((t) => t.task_id).sort()).toEqual([a, c].sort());
    expect(near.find((t) => t.task_id === a)).toMatchObject({
      loop_after: true,
      loop_before: false,
    });
    expect(near.find((t) => t.task_id === c)).toMatchObject({
      loop_after: false,
      loop_before: true,
    });
    const found = async (u: TestUser, text: string) =>
      (await post(u, '/choices', { tasks: [b], q: text })).body.data.tasks.map(
        (t: Row) => t.task_id,
      );
    expect(await found(O, 'alpha')).toEqual([a, secret]);
    expect(await found(A, 'alpha')).toEqual([a]);
    expect(await found(O, '%')).toEqual([]);
  });
});
