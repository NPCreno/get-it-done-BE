/**
 * FEAT-30 rich descriptions: saved only over the text the edit started from,
 * the 10,000 character limit, who may save, and the "is editing" event.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { API_CONTRACT } from '../src/common/api-contract';
import { NotificationsService } from '../src/notifications/notifications.service';

const MAX = API_CONTRACT.limits.descriptionMax;

describe('descriptions (FEAT-30)', () => {
  let app: INestApplication;
  let O: TestUser; // project owner
  let M: TestUser; // member
  let S: TestUser; // stranger
  let P: string;
  let T: string;
  const server = () => app.getHttpServer();
  const save = (
    u: TestUser,
    path: string,
    description: unknown,
    base: unknown,
  ) =>
    request(server())
      .put(`/api/${path}/description`)
      .set(bearer(u))
      .send({ description, base });
  const stored = async (table: string, col: string, id: string) =>
    (
      await queryDb<{ description: string | null }>(
        BASE_URL,
        API_TEST_DB,
        `SELECT "description" FROM "${table}" WHERE "${col}" = $1`,
        [id],
      )
    )[0].description;
  const task = () => stored('task_instance_entity', 'task_id', T);

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'descowner');
    M = await signupAndLogin(app, 'descmember');
    S = await signupAndLogin(app, 'descstranger');
  }, 60000);
  beforeEach(async () => {
    P = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, P, M.username)).status).toBe(201);
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(O))
      .send({
        title: 'Task',
        description: 'one',
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        project_id: P,
      });
    T = res.body.data.task_id;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('saves over the text it started from, then clears it', async () => {
    const res = await save(O, `tasks/${T}`, '# Goal\n- [ ] Ship', 'one');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      saved: true,
      description: '# Goal\n- [ ] Ship',
      by: null,
    });
    expect(await task()).toBe('# Goal\n- [ ] Ship');
    const cleared = await save(O, `tasks/${T}`, null, '# Goal\n- [ ] Ship');
    expect(cleared.body.data.saved).toBe(true);
    expect(await task()).toBeNull();
    // Empty and null are the same starting text.
    expect((await save(O, `tasks/${T}`, 'x', '')).body.data.saved).toBe(true);
  });

  it('never overwrites what someone else saved meanwhile', async () => {
    await save(M, `tasks/${T}`, 'from M', 'one');
    const late = await save(O, `tasks/${T}`, 'from O', 'one');
    expect(late.status).toBe(200);
    expect(late.body.data).toMatchObject({
      saved: false,
      description: 'from M',
    });
    expect(await task()).toBe('from M');
    // The same text twice is fine, whatever it started from.
    expect((await save(O, `tasks/${T}`, 'from M', 'one')).body.data.saved).toBe(
      true,
    );
  });

  it('lets one of two saves at once win', async () => {
    const both = await Promise.all([
      save(O, `tasks/${T}`, 'a', 'one'),
      save(M, `tasks/${T}`, 'b', 'one'),
    ]);
    expect(both.map((r) => r.body.data.saved).sort()).toEqual([false, true]);
  });

  it('takes 10,000 characters, not more, also on the other routes', async () => {
    const full = 'x'.repeat(MAX);
    expect(MAX).toBe(10000);
    expect((await save(O, `tasks/${T}`, full, 'one')).body.data.saved).toBe(
      true,
    );
    expect((await save(O, `tasks/${T}`, `${full}x`, full)).status).toBe(400);
    expect((await save(O, `tasks/${T}`, 7, full)).status).toBe(400);
    expect((await save(O, `tasks/${T}`, 'x', undefined)).status).toBe(400);
    const patch = (description: string) =>
      request(server())
        .patch(`/api/tasks/${T}`)
        .set(bearer(O))
        .send({ description });
    expect((await patch(full)).status).toBe(200);
    expect((await patch(`${full}x`)).status).toBe(400);
  });

  it('is for people who can use the task', async () => {
    expect((await save(S, `tasks/${T}`, 'x', 'one')).status).toBe(404);
    expect(
      (
        await request(server())
          .post(`/api/tasks/${T}/description/editing`)
          .set(bearer(S))
          .send({ editing: true })
      ).status,
    ).toBe(404);
    expect(await task()).toBe('one');
  });

  it("is the owner's on a project", async () => {
    const at = `projects/${P}`;
    const old = await stored('project_entity', 'project_id', P);
    expect((await save(O, at, '**About**', old)).body.data.saved).toBe(true);
    expect((await save(O, at, 'late', old)).body.data).toMatchObject({
      saved: old === '**About**',
      description: '**About**',
    });
    expect((await save(M, at, 'x', '**About**')).status).toBe(403);
    expect((await save(S, at, 'x', '**About**')).status).toBe(401);
    expect(await stored('project_entity', 'project_id', P)).toBe('**About**');
  });

  it('tells the others on the project who is editing', async () => {
    const heard: Record<string, string[]> = { O: [], M: [], S: [] };
    const streams = app.get(NotificationsService);
    const subs = Object.entries({ O, M, S }).map(([k, u]) =>
      streams.getNotificationStream(u.user_id).subscribe((e) => {
        if (e.type === API_CONTRACT.descriptions.sseEventType)
          heard[k].push(e.data as string);
      }),
    );
    const res = await request(server())
      .post(`/api/tasks/${T}/description/editing`)
      .set(bearer(M))
      .send({ editing: true });
    expect(res.status).toBe(201);
    await new Promise((r) => setTimeout(r, 200));
    subs.forEach((s) => s.unsubscribe());
    expect(heard.O.map((d) => JSON.parse(d) as unknown)).toEqual([
      { task_id: T, username: M.username, editing: true },
    ]);
    expect(heard.M).toEqual([]);
    expect(heard.S).toEqual([]);
  });

  it('is in the activity: a line for the text, one for each tick', async () => {
    const at = `tasks/${T}`;
    const list = '- [ ] New **shots**\n- [ ] Link';
    const a = '- [x] New **shots**\n- [ ] Link';
    const b = '- [x] New **shots**\n- [x] Link';
    await save(O, at, 'two', 'one');
    await save(O, at, list, 'two');
    await save(M, at, a, list);
    await save(M, at, b, a);
    // taken back at once: as if it never was
    await save(M, at, a, b);
    const late = await save(O, at, 'late', list);
    expect(late.body.data).toEqual({
      saved: false,
      description: a,
      by: M.username,
    });
    // the plain update is noticed too
    await request(server())
      .patch(`/api/tasks/${T}`)
      .set(bearer(O))
      .send({ description: 'plain', title: 'Task' });
    const lines = await queryDb(
      BASE_URL,
      API_TEST_DB,
      `SELECT "kind", "from", "to" FROM "task_activity" WHERE "task_id" = $1 ORDER BY "created_at"`,
      [T],
    );
    expect(lines).toEqual([
      { kind: 'description', from: null, to: {} },
      {
        kind: 'check',
        from: { text: 'New **shots**', checked: false },
        to: { text: 'New **shots**', checked: true },
      },
      { kind: 'description', from: null, to: {} },
    ]);
  });
});
