/**
 * FEAT-35 what a device needs after it was offline: ids it chose itself (the
 * same one twice makes one task), the task as it is now with who changed what,
 * a history line for a value that wasn't used, and a way back from the trash.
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
const S = API_CONTRACT.sync;
type Row = Record<string, any>;

describe('changes made offline (FEAT-35)', () => {
  let app: INestApplication;
  let O: TestUser;
  let A: TestUser;
  let X: TestUser;
  let P: string;
  const http = () => request(app.getHttpServer());
  const newId = () => `task-${randomUUID()}`;

  const create = (u: TestUser, extra: Row = {}) =>
    http()
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title: 'Publish post',
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        project_id: P,
        ...extra,
      });
  const make = async (u: TestUser, extra: Row = {}) => {
    const task_id = newId();
    const res = await create(u, { task_id, ...extra });
    expect(res.body.status).toBe('success');
    return task_id;
  };
  const patch = (u: TestUser, id: string, body: Row) =>
    http().patch(`/api/tasks/${id}`).set(bearer(u)).send(body);
  const now = (u: TestUser, id: string) =>
    http().get(`/api/task-sync/${id}`).set(bearer(u));
  const clash = (u: TestUser, id: string, body: Row) =>
    http().post(`/api/task-sync/${id}/clash`).set(bearer(u)).send(body);
  const restore = (u: TestUser, id: string) =>
    http().post(`/api/task-sync/${id}/restore`).set(bearer(u));
  const activity = async (u: TestUser, id: string) =>
    (
      await http().get(`/api/task-comments/task/${id}`).set(bearer(u))
    ).body.data.activity.filter((a: Row) => a.kind !== 'created') as Row[];

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'syncowner');
    A = await signupAndLogin(app, 'syncana');
    X = await signupAndLogin(app, 'syncstranger');
    P = await createProject(app, O, 'Sync');
    await addMember(app, O, P, A.username);
  });
  afterAll(async () => {
    await app.close();
  });

  it('TS1 the same id twice makes one task, and its assignee hears once', async () => {
    const task_id = newId();
    for (let i = 0; i < 2; i += 1) {
      const res = await create(O, { task_id, assignee_id: A.user_id });
      expect(res.body.status).toBe('success');
      expect(res.body.data.task_id).toBe(task_id);
      expect(JSON.stringify(res.body)).not.toContain('password');
    }
    const [n] = await q(
      `SELECT count(*)::int AS n FROM task_instance_entity WHERE task_id = $1`,
      [task_id],
    );
    expect(n.n).toBe(1);
    const [m] = await q(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'assignment'`,
      [A.user_id],
    );
    expect(m.n).toBe(1);
    // In the trash it is still made: sending it again doesn't bring a second.
    await http().delete(`/api/tasks/${task_id}`).set(bearer(O));
    expect((await create(O, { task_id })).body.data.task_id).toBe(task_id);
  });

  it('TS2 someone else’s id, or one of another shape, is refused', async () => {
    const task_id = await make(O);
    const res = await create(A, { task_id });
    expect(res.body.status).toBe('error');
    expect(res.body.data).toBeUndefined();
    for (const bad of ['task-1', randomUUID(), `TMP-${randomUUID()}`, 7])
      expect((await create(O, { task_id: bad })).status).toBe(400);
  });

  it('TS3 a subtask takes an id too', async () => {
    const task_id = await make(O);
    const taskSubInstance_id = `subTask-${randomUUID()}`;
    const body = {
      task_id,
      taskSubInstance_id,
      title: 'Crop it',
      status: 'Pending',
    };
    const send = (u: TestUser) =>
      http().post('/api/tasks/createSubTask').set(bearer(u)).send(body);
    for (let i = 0; i < 2; i += 1) {
      const res = await send(O);
      expect(res.body.data.taskSubInstance_id).toBe(taskSubInstance_id);
      expect(JSON.stringify(res.body)).not.toContain('password');
    }
    expect((await send(A)).body.status).toBe('error');
    const [n] = await q(
      `SELECT count(*)::int AS n FROM task_sub_instance_entity WHERE "taskSubInstance_id" = $1`,
      [taskSubInstance_id],
    );
    expect(n.n).toBe(1);
  });

  it('TS4 the task now, and who else changed what last', async () => {
    const due = '2030-01-08T10:00:00.000Z';
    const id = await make(O, { due_date: due });
    await patch(A, id, { due_date: '2030-01-07T10:00:00.000Z' });
    await patch(O, id, { title: 'My own title' });
    const res = await now(O, id);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual([...S.fields.now].sort());
    expect(res.body.data).toMatchObject({
      title: 'My own title',
      priority: 'Low',
      status: 'Pending',
      due_date: '2030-01-07T10:00:00.000Z',
      start_date: null,
      trashed: null,
    });
    // Mine is no news to me.
    expect(res.body.data.changes).toEqual([
      { kind: 'due', username: A.username, at: expect.any(String) },
    ]);
    expect((await now(X, id)).status).toBe(404);
    expect((await now(O, newId())).status).toBe(404);
    expect((await http().get(`/api/task-sync/${id}`)).status).toBe(401);
  });

  it('TS5 keeping mine: one line, with what wasn’t used', async () => {
    const id = await make(O, { due_date: '2030-01-08T10:00:00.000Z' });
    await patch(A, id, { due_date: '2030-01-07T10:00:00.000Z' });
    await patch(O, id, { due_date: '2030-01-09T10:00:00.000Z' });
    const res = await clash(O, id, {
      field: 'dates',
      kept: 'mine',
      mine: { start: null, due: '2030-01-09T10:00:00.000Z' },
      theirs: { start: null, due: '2030-01-07T10:00:00.000Z' },
      by: 'ana',
    });
    expect(res.status).toBe(200);
    const lines = await activity(A, id);
    expect(lines.map((l) => [l.kind, l.username])).toEqual([
      ['due', A.username],
      ['clash', O.username],
    ]);
    expect(lines[1].from).toEqual({
      field: 'dates',
      side: 'theirs',
      by: 'ana',
      text: null,
      start: null,
      due: '2030-01-07T10:00:00.000Z',
    });
    expect(lines[1].to).toMatchObject({
      side: 'mine',
      by: null,
      due: '2030-01-09T10:00:00.000Z',
    });
  });

  it('TS6 keeping theirs leaves the task as it is and every other line', async () => {
    const id = await make(O);
    await patch(O, id, { title: 'First of mine' });
    await patch(A, id, { title: 'Ana says' });
    await clash(O, id, {
      field: 'title',
      kept: 'theirs',
      mine: { text: 'Mine' },
      theirs: { text: 'Ana says' },
      by: 'ana',
    });
    expect((await now(O, id)).body.data.title).toBe('Ana says');
    const lines = await activity(O, id);
    expect(lines.map((l) => l.kind)).toEqual(['title', 'title', 'clash']);
    expect(lines[2].from).toMatchObject({ side: 'mine', text: 'Mine' });
  });

  it('TS7 a clash is checked, and only for people on the task', async () => {
    const id = await make(O);
    const good = {
      field: 'title',
      kept: 'mine',
      mine: { text: 'a' },
      theirs: { text: 'b' },
    };
    expect((await clash(X, id, good)).status).toBe(404);
    for (const bad of [
      { ...good, field: 'status' },
      { ...good, kept: 'both' },
      { ...good, mine: { text: 5 } },
      { ...good, mine: undefined },
      { ...good, theirs: { due: 'soon' } },
      {
        ...good,
        mine: { text: 'x'.repeat(API_CONTRACT.limits.descriptionMax + 1) },
      },
    ])
      expect((await clash(O, id, bad)).status).toBe(400);
  });

  it('TS8 a task deleted meanwhile says by whom, and comes back', async () => {
    const id = await make(A);
    await http().delete(`/api/tasks/${id}`).set(bearer(O));
    const res = await now(A, id);
    expect(res.body.data.trashed).toEqual({
      username: O.username,
      mine: false,
      at: expect.any(String),
      can_restore: true,
    });
    expect((await now(O, id)).body.data.trashed.mine).toBe(true);
    expect((await restore(X, id)).status).toBe(404);
    expect((await restore(A, id)).status).toBe(200);
    expect((await now(A, id)).body.data.trashed).toBeNull();
    expect((await patch(A, id, { title: 'With my change' })).status).toBe(200);
    // Once more is no error: it is there already.
    expect((await restore(A, id)).status).toBe(200);
  });

  it('TS9 one that went with its project can’t come back by itself', async () => {
    const project = await createProject(app, O, 'Gone');
    const id = await make(O, { project_id: project });
    await http().delete(`/api/projects/${project}`).set(bearer(O));
    expect((await now(O, id)).body.data.trashed).toMatchObject({
      mine: true,
      can_restore: false,
    });
    const res = await restore(O, id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(S.messages.cantRestore);
  });
});
