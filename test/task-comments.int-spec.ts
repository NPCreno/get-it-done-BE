/**
 * FEAT-29 comments and activity: who may read and write, private notes,
 * unread counts, mentions and notifications, edit / delete / undo, repeating
 * tasks (series or one day), paging, and the lines a task's changes leave.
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
import { NotificationsService } from '../src/notifications/notifications.service';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const C = API_CONTRACT.comments;
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
type Row = Record<string, any>;

describe('task comments (FEAT-29)', () => {
  let app: INestApplication;
  let O: TestUser; // project owner
  let M: TestUser; // member
  let N: TestUser; // another member
  let S: TestUser; // stranger
  let P: string;
  const http = () => request(app.getHttpServer());

  const create = async (u: TestUser, body: Row = {}): Promise<Row> => {
    const res = await http()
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
  const say = (u: TestUser, task: string, body: unknown, extra: Row = {}) =>
    http()
      .post(`/api/task-comments/task/${task}`)
      .set(bearer(u))
      .send({ body, ...extra });
  const said = async (
    u: TestUser,
    task: string,
    body: string,
    extra: Row = {},
  ): Promise<Row> => {
    const res = await say(u, task, body, extra);
    expect([res.status, res.body.message]).toEqual([201, undefined]);
    return res.body.data;
  };
  const read = (u: TestUser, task: string, query = '') =>
    http().get(`/api/task-comments/task/${task}${query}`).set(bearer(u));
  const open = async (u: TestUser, task: string, query = ''): Promise<Row> => {
    const res = await read(u, task, query);
    expect(res.status).toBe(200);
    return res.body.data;
  };
  const markRead = (u: TestUser, task: string, comment_id: string) =>
    http()
      .post(`/api/task-comments/task/${task}/read`)
      .set(bearer(u))
      .send({ comment_id });
  const edit = (u: TestUser, id: string, body: Row) =>
    http().patch(`/api/task-comments/${id}`).set(bearer(u)).send(body);
  const del = (u: TestUser, id: string) =>
    http().delete(`/api/task-comments/${id}`).set(bearer(u));
  const undo = (u: TestUser, id: string) =>
    http().post(`/api/task-comments/${id}/restore`).set(bearer(u));
  const board = async (u: TestUser): Promise<Row[]> => {
    const res = await http()
      .get(`/api/tasks/getTasksByProj/${P}?${ALL}`)
      .set(bearer(u));
    expect(res.status).toBe(200);
    return res.body;
  };
  const inbox = async (u: TestUser): Promise<Row[]> =>
    (
      await http().get('/api/notifications').set(bearer(u))
    ).body.data.items.filter(
      (n: Row) => n.type === 'comment' || n.type === 'mention',
    );
  const bodies = (t: Row) => t.comments.map((c: Row) => c.body);
  const kinds = (t: Row) => t.activity.map((a: Row) => a.kind);

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'cmtowner');
    M = await signupAndLogin(app, 'cmtmember');
    N = await signupAndLogin(app, 'cmtnew');
    S = await signupAndLogin(app, 'cmtstranger');
  }, 60000);
  beforeEach(async () => {
    await q('DELETE FROM notifications');
    P = await createProject(app, O, 'Launch');
    for (const u of [M, N])
      expect((await addMember(app, O, P, u.username)).status).toBe(201);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TC1 adds and lists, oldest first, in the contract shape', async () => {
    const t = await create(O, { project_id: P });
    const first = await said(O, t.task_id, '  First\nline  ');
    await said(M, t.task_id, 'Second');
    expect(Object.keys(first).sort()).toEqual([...C.fields.comment].sort());
    expect(first).toMatchObject({
      body: 'First\nline',
      username: O.username,
      private: false,
      day_only: false,
      edited_at: null,
    });
    const d = await open(M, t.task_id);
    expect(Object.keys(d).sort()).toEqual([...C.fields.timeline].sort());
    expect(Object.keys(d.task).sort()).toEqual([...C.fields.task].sort());
    expect(bodies(d)).toEqual(['First\nline', 'Second']);
    expect(d).toMatchObject({ filter: 'all', total: 2, earlier: 0 });
    expect(d.comments.map((c: Row) => c.unread)).toEqual([true, false]);
    expect(d.task).toMatchObject({ title: 'Task', project_title: 'Launch' });
    expect(d.task.people.map((p: Row) => [p.username, p.role])).toEqual([
      [O.username, 'owner'],
      [M.username, 'member'],
      [N.username, 'member'],
    ]);
    expect(kinds(d)).toEqual(['created']);
    expect(Object.keys(d.activity[0]).sort()).toEqual(
      [...C.fields.activity].sort(),
    );
    expect(d.activity[0].username).toBe(O.username);
  });

  it('TC2 a stranger gets 404 everywhere; bad input is 400', async () => {
    const t = await create(O, { project_id: P });
    const c = await said(O, t.task_id, 'Hi');
    for (const res of [
      await read(S, t.task_id),
      await say(S, t.task_id, 'Hi'),
      await markRead(S, t.task_id, c.id),
      await edit(S, c.id, { body: 'x' }),
      await del(S, c.id),
      await undo(S, c.id),
      await markRead(O, t.task_id, randomUUID()),
      await del(O, randomUUID()),
    ])
      expect(res.status).toBe(404);
    for (const body of ['', '   ', 'a\u0000b', 'x'.repeat(C.bodyMax + 1), 5])
      expect((await say(O, t.task_id, body)).status).toBe(400);
    expect((await say(O, t.task_id, 'x'.repeat(C.bodyMax))).status).toBe(201);
    expect((await read(O, t.task_id, '?limit=0')).status).toBe(400);
    expect((await read(O, t.task_id, '?before=x')).status).toBe(400);
    expect((await del(O, 'x')).status).toBe(400);
    expect(
      (await http().get(`/api/task-comments/task/${t.task_id}`)).status,
    ).toBe(401);
  });

  it('TC3 the same id twice adds one comment; an id of someone else is refused', async () => {
    const t = await create(O, { project_id: P });
    const id = randomUUID();
    await said(O, t.task_id, 'Once', { id });
    expect((await said(O, t.task_id, 'Once', { id })).id).toBe(id);
    expect((await say(M, t.task_id, 'Mine', { id })).status).toBe(400);
    expect((await open(O, t.task_id)).total).toBe(1);
    expect(await inbox(M)).toHaveLength(0);
  });

  it('TC4 a note made alone stays private after the project is shared', async () => {
    P = await createProject(app, O, 'Alone');
    const t = await create(O, { project_id: P });
    expect(await said(O, t.task_id, 'Secret')).toMatchObject({ private: true });
    await addMember(app, O, P, M.username);
    await said(O, t.task_id, 'For all');
    expect(bodies(await open(O, t.task_id))).toEqual(['Secret', 'For all']);
    const d = await open(M, t.task_id);
    expect(bodies(d)).toEqual(['For all']);
    expect(d.total).toBe(1);
    expect((await board(M))[0].comments).toMatchObject({ count: 1 });
    expect((await board(O))[0].comments).toMatchObject({ count: 2, unread: 0 });
    const own = await create(O);
    expect(await said(O, own.task_id, 'Note')).toMatchObject({ private: true });
    expect((await read(M, own.task_id)).status).toBe(404);
  });

  it('TC5 unread: others only, read up to a comment, never back', async () => {
    const t = await create(O, { project_id: P });
    expect((await board(O))[0].comments).toBeNull();
    const a = await said(M, t.task_id, 'one');
    const b = await said(M, t.task_id, 'two');
    const sum = async (u: TestUser) => (await board(u))[0].comments;
    expect(await sum(O)).toMatchObject({
      count: 2,
      unread: 2,
      last: { body: 'two', username: M.username },
    });
    expect(Object.keys(await sum(O)).sort()).toEqual(
      [...API_CONTRACT.tasks.fields.commentSummary].sort(),
    );
    expect(await sum(M)).toMatchObject({ count: 2, unread: 0 });
    expect((await markRead(O, t.task_id, b.id)).status).toBe(200);
    expect((await markRead(O, t.task_id, a.id)).status).toBe(200);
    expect(await sum(O)).toMatchObject({ unread: 0 });
    expect((await inbox(O)).every((n) => n.read)).toBe(true);
  });

  it('TC6 notifies who it is for and earlier commenters; a mention says so', async () => {
    const t = await create(O, { project_id: P, title: 'Write it' });
    await said(M, t.task_id, 'Shall I?');
    expect((await inbox(O))[0]).toMatchObject({
      type: 'comment',
      title: `${M.username} commented on Write it`,
      message: '“Shall I?”',
    });
    expect(await inbox(N)).toHaveLength(0);
    const c = await said(O, t.task_id, `Yes, with @${N.username} @nobody`, {
      mentions: [N.user_id, S.user_id, O.user_id, M.user_id],
    });
    expect(c.mentions).toEqual([{ user_id: N.user_id, username: N.username }]);
    const [n] = await inbox(N);
    expect(n).toMatchObject({
      type: 'mention',
      title: `${O.username} mentioned you on Write it`,
      actionTarget: `/projects/${P}?task=${encodeURIComponent(t.task_id)}&comment=${c.id}`,
    });
    expect((await inbox(M)).map((x) => x.type)).toEqual(['comment']);
    expect(await inbox(O)).toHaveLength(1);
    expect(await inbox(S)).toHaveLength(0);
  });

  it('TC7 edits: mine only, the text before is kept, a new mention is told', async () => {
    const t = await create(O, { project_id: P });
    const c = await said(O, t.task_id, 'Frist');
    expect((await edit(M, c.id, { body: 'x' })).status).toBe(403);
    expect(
      (await edit(O, c.id, { body: 'Frist' })).body.data.edited_at,
    ).toBeNull();
    const res = await edit(O, c.id, {
      body: `First @${M.username}`,
      mentions: [M.user_id],
    });
    expect(res.body.data).toMatchObject({ previous_body: 'Frist' });
    expect(res.body.data.edited_at).not.toBeNull();
    expect((await inbox(M)).map((n) => n.type)).toEqual(['mention']);
    await edit(O, c.id, { body: `1st @${M.username}`, mentions: [M.user_id] });
    expect(await inbox(M)).toHaveLength(1);
  });

  it('TC8 delete and undo: author or project owner; notifications follow', async () => {
    const t = await create(O, { project_id: P });
    const mine = await said(M, t.task_id, `@${O.username}`, {
      mentions: [O.user_id],
    });
    const other = await said(O, t.task_id, 'Mine');
    expect((await del(M, other.id)).status).toBe(403);
    expect((await del(M, mine.id)).status).toBe(200);
    expect((await del(M, mine.id)).status).toBe(404);
    expect(await inbox(O)).toHaveLength(0);
    let d = await open(N, t.task_id);
    expect(bodies(d)).toEqual(['Mine']);
    expect(d.activity.at(-1)).toMatchObject({
      kind: 'commentDeleted',
      username: M.username,
    });
    expect(JSON.stringify(d)).not.toContain(`@${O.username}`);
    expect((await undo(O, mine.id)).status).toBe(409);
    expect((await undo(M, mine.id)).status).toBe(200);
    expect(await inbox(O)).toHaveLength(1);
    await del(O, mine.id);
    d = await open(M, t.task_id);
    expect(d.activity.at(-1)).toMatchObject({
      kind: 'commentRemoved',
      username: O.username,
    });
    await q(`UPDATE task_comments SET deleted_at = now() - interval '1 hour'`);
    expect((await undo(O, mine.id)).status).toBe(409);
    await del(O, other.id);
    expect(kinds(await open(M, t.task_id))).toEqual([
      'created',
      'commentRemoved',
    ]);
  });

  it('TC9 pages back; the first page reaches the first new one and `around`', async () => {
    const t = await create(O, { project_id: P });
    const ids: string[] = [];
    for (let i = 1; i <= 12; i++)
      ids.push((await said(O, t.task_id, `c${i}`)).id);
    const d = await open(O, t.task_id);
    expect(bodies(d)).toEqual(['c7', 'c8', 'c9', 'c10', 'c11', 'c12']);
    expect(d).toMatchObject({ total: 12, earlier: 6 });
    const older = await open(O, t.task_id, `?before=${ids[6]}&limit=4`);
    expect(bodies(older)).toEqual(['c3', 'c4', 'c5', 'c6']);
    expect(older).toMatchObject({ earlier: 2, activity: [] });
    await markRead(M, t.task_id, ids[2]);
    expect(bodies(await open(M, t.task_id))[0]).toBe('c3');
    expect(bodies(await open(O, t.task_id, `?around=${ids[1]}`))[0]).toBe('c1');
  });

  it('TC10 a repeating task: the series sees it on every day, a day only its own', async () => {
    await create(O, {
      project_id: P,
      isRecurring: true,
      repeat: {
        rrule: 'FREQ=DAILY',
        start: new Date().toISOString().slice(0, 10),
      },
    });
    const copies = (await board(O)).filter((r) => r.title === 'Task');
    expect(copies.length).toBeGreaterThan(1);
    const [a, b] = copies;
    await said(O, a.task_id, 'Every day');
    expect(
      await said(M, a.task_id, 'Just today', { scope: 'day' }),
    ).toMatchObject({ day_only: true });
    expect(bodies(await open(O, a.task_id))).toEqual([
      'Every day',
      'Just today',
    ]);
    const other = await open(N, b.task_id);
    expect(bodies(other)).toEqual(['Every day']);
    expect(other.task).toMatchObject({
      template_id: expect.any(String),
      occurrence_date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    });
    // Reading it on one day reads it on all.
    await markRead(N, b.task_id, other.comments[0].id);
    expect(
      (await open(N, a.task_id)).comments.map((c: Row) => c.unread),
    ).toEqual([false, true]);
    // Stopping keeps the series' comments on the task that stays.
    const stop = await http()
      .patch(`/api/tasks/${a.task_id}/repeat`)
      .set(bearer(O))
      .send({ rrule: null });
    expect(stop.status).toBe(200);
    const after = await open(O, a.task_id);
    expect(bodies(after)).toEqual(['Every day', 'Just today']);
    expect(after.activity.at(-1)).toMatchObject({
      kind: 'repeat',
      from: 'FREQ=DAILY',
      to: null,
    });
    // And repeating again carries them over.
    await http()
      .patch(`/api/tasks/${a.task_id}/repeat`)
      .set(bearer(O))
      .send({ rrule: 'FREQ=WEEKLY;BYDAY=MO' });
    expect(bodies(await open(O, a.task_id))).toContain('Every day');
  });

  it("TC11 a task's changes leave lines; one taken back leaves none", async () => {
    const t = await create(O, { project_id: P });
    const change = (u: TestUser, body: Row) =>
      http().patch(`/api/tasks/${t.task_id}`).set(bearer(u)).send(body);
    expect((await change(M, { priority: 'High' })).status).toBe(200);
    await http()
      .patch(`/api/tasks/${t.task_id}/assignee`)
      .set(bearer(O))
      .send({ assignee_id: M.user_id });
    await http()
      .patch(`/api/tasks/update-task-status/${t.task_id}/status/Complete`)
      .set(bearer(M));
    const d = await open(O, t.task_id);
    expect(
      d.activity.map((a: Row) => [a.kind, a.username, a.from, a.to]),
    ).toEqual([
      ['created', O.username, null, null],
      ['priority', M.username, 'Low', 'High'],
      [
        'assignee',
        O.username,
        null,
        { user_id: M.user_id, username: M.username },
      ],
      ['status', M.username, 'Pending', 'Complete'],
    ]);
    await http()
      .patch(`/api/tasks/update-task-status/${t.task_id}/status/Pending`)
      .set(bearer(M));
    expect(kinds(await open(O, t.task_id))).toEqual([
      'created',
      'priority',
      'assignee',
    ]);
  });

  it("TC12 a project I can't open is not named", async () => {
    const secret = await createProject(app, O, 'Secret plans');
    const t = await create(O, { project_id: secret });
    const moved = await http()
      .patch(`/api/tasks/${t.task_id}/position`)
      .set(bearer(O))
      .send({ projectId: P });
    expect(moved.status).toBe(200);
    const line = async (u: TestUser) =>
      (await open(u, t.task_id)).activity.at(-1);
    expect(await line(O)).toMatchObject({
      kind: 'project',
      from: { title: 'Secret plans' },
      to: { title: 'Launch' },
    });
    expect(await line(M)).toMatchObject({
      from: { project_id: null, title: null },
      to: { title: 'Launch' },
    });
  });

  it('TC13 the filter is remembered per person; live events reach the others', async () => {
    const t = await create(O, { project_id: P });
    const set = (filter: string) =>
      http().put('/api/task-comments/filter').set(bearer(O)).send({ filter });
    expect((await set('comments')).body.data).toEqual({ filter: 'comments' });
    expect((await set('x')).status).toBe(400);
    expect((await open(O, t.task_id)).filter).toBe('comments');
    expect((await open(M, t.task_id)).filter).toBe('all');

    const seen: [string, Row][] = [];
    const service = app.get(NotificationsService);
    const subs = [O, M].map((u) =>
      service.getNotificationStream(u.user_id).subscribe((e) => {
        if (e.type === C.sseEventType)
          seen.push([u.username, JSON.parse(e.data as string)]);
      }),
    );
    await said(O, t.task_id, 'Live');
    await new Promise((r) => setTimeout(r, 300));
    subs.forEach((s) => s.unsubscribe());
    expect(seen).toEqual([
      [M.username, { project_id: P, task_id: t.task_id, template_id: null }],
    ]);
  });
});
