/**
 * FEAT-21a: the trash through the real app. A delete (task, repeating series,
 * project) moves it to the deleter's trash with an id for Undo; reads keep
 * hiding it; restore brings back exactly its rows; delete forever and the
 * 30-day purge remove them; only the deleter sees the entry; a skipped
 * repeating day never goes to the trash.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { createProject } from './chat-fixtures';
import { TrashService } from '../src/trash/trash.service';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
const SECRET = 'trash-int-secret-0123456789';
const M = API_CONTRACT.trash.messages;
type Row = Record<string, any>;

describe('trash (FEAT-21a)', () => {
  let app: INestApplication;
  let A: TestUser;
  let B: TestUser;
  let projectId: string;
  let trash: TrashService;
  const server = () => app.getHttpServer();
  const list = (u: TestUser = A) =>
    request(server()).get('/api/trash').set(bearer(u));
  const restore = (id: string, u: TestUser = A) =>
    request(server()).post(`/api/trash/${id}/restore`).set(bearer(u));
  const forever = (id: string, u: TestUser = A) =>
    request(server()).delete(`/api/trash/${id}`).set(bearer(u));
  const tasks = async (project = projectId) =>
    (
      await request(server())
        .get(`/api/tasks/getTasksByProj/${project}?${ALL}`)
        .set(bearer(A))
    ).body as Row[];
  const create = async (title: string, extra: Record<string, unknown> = {}) => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(A))
      .send({
        title,
        priority: 'Low',
        status: 'Pending',
        project_id: projectId,
        isRecurring: false,
        ...extra,
      });
    expect(res.body.status).toBe('success');
    const [row] = await q<{ task_id: string }>(
      `SELECT task_id FROM task_instance_entity WHERE title = $1
        ORDER BY "createdAt" LIMIT 1`,
      [title],
    );
    return row.task_id;
  };
  const delTask = (taskId: string, query = '') =>
    request(server()).delete(`/api/tasks/${taskId}${query}`).set(bearer(A));

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = SECRET;
    app = await createTestApp();
    trash = app.get(TrashService, { strict: false });
    A = await signupAndLogin(app, `trA${Date.now() % 1e7}`);
    B = await signupAndLogin(app, `trB${Date.now() % 1e7}`);
    projectId = await createProject(app, A, 'Garden');
  });
  afterAll(async () => {
    delete process.env.INTERNAL_API_SECRET;
    await app.close();
  });
  afterEach(() => jest.restoreAllMocks());

  it('TR1 a task delete goes to the trash; restore brings it back', async () => {
    const id = await create('Water the roses');
    const del = await delTask(id);
    expect(del.body.status).toBe('success');
    const trashId = del.body.data.trash_id as string;
    expect(trashId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await tasks()).map((t) => t.task_id)).not.toContain(id);

    const l = await list();
    expect(l.status).toBe(200);
    expect(l.body.data.days).toBe(30);
    const item = l.body.data.items.find((i: Row) => i.id === trashId);
    expect(Object.keys(item).sort()).toEqual(
      [...API_CONTRACT.trash.fields.item].sort(),
    );
    expect(item).toMatchObject({
      kind: 'task',
      title: 'Water the roses',
      project_id: projectId,
      project_title: 'Garden',
      count: null,
    });
    expect(
      new Date(item.purgeAt).getTime() - new Date(item.trashedAt).getTime(),
    ).toBe(30 * 86_400_000);

    const r = await restore(trashId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      message: M.restored,
      data: { id: trashId, kind: 'task', task_id: id, project_id: projectId },
    });
    expect((await tasks()).map((t) => t.task_id)).toContain(id);
    expect(
      await q(`SELECT trash_id FROM task_instance_entity WHERE task_id = $1`, [
        id,
      ]),
    ).toEqual([{ trash_id: null }]);
    expect((await restore(trashId)).status).toBe(404);
  });

  it('TR2 only the deleter sees or restores it; a bad id is 404', async () => {
    const id = await create('Trim hedge');
    const trashId = (await delTask(id)).body.data.trash_id as string;
    expect((await list(B)).body.data.items.map((i: Row) => i.id)).not.toContain(
      trashId,
    );
    const r = await restore(trashId, B);
    expect(r.status).toBe(404);
    expect(r.body.message).toBe(M.notFound);
    expect((await forever(trashId, B)).status).toBe(404);
    expect((await restore('not-a-uuid')).status).toBe(404);
    expect((await request(server()).get('/api/trash')).status).toBe(401);
  });

  it('TR3 delete forever removes the task and its entry', async () => {
    const id = await create('Rake leaves');
    const trashId = (await delTask(id)).body.data.trash_id as string;
    const f = await forever(trashId);
    expect(f.status).toBe(200);
    expect(f.body).toMatchObject({ message: M.deleted, data: { id: trashId } });
    expect(
      await q(`SELECT 1 FROM task_instance_entity WHERE task_id = $1`, [id]),
    ).toEqual([]);
    expect(
      await q(`SELECT 1 FROM trash_items WHERE id = $1`, [trashId]),
    ).toEqual([]);
  });

  it('TR4 a project delete takes its tasks; an earlier-trashed task keeps its own entry', async () => {
    const p = await createProject(app, A, 'Shed');
    const make = async (title: string) => {
      await request(server()).post('/api/tasks/create').set(bearer(A)).send({
        title,
        priority: 'Low',
        status: 'Pending',
        project_id: p,
        isRecurring: false,
      });
      const [r] = await q<{ task_id: string }>(
        `SELECT task_id FROM task_instance_entity WHERE title = $1`,
        [title],
      );
      return r.task_id;
    };
    const keep = await make('Paint door');
    const early = await make('Fix roof');
    const earlyTrash = (await delTask(early)).body.data.trash_id as string;
    const del = await request(server())
      .delete(`/api/projects/${p}`)
      .set(bearer(A));
    expect(del.body.status).toBe('success');
    const projTrash = del.body.data.trash_id as string;
    const items = (await list()).body.data.items as Row[];
    expect(items.find((i) => i.id === projTrash)).toMatchObject({
      kind: 'project',
      title: 'Shed',
      project_title: null,
      count: 1,
    });
    // The task can't come back while its project is in the trash.
    const blocked = await restore(earlyTrash);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(M.parentInTrash);

    expect((await restore(projTrash)).status).toBe(200);
    expect((await tasks(p)).map((t) => t.task_id)).toEqual([keep]);
    expect((await restore(earlyTrash)).status).toBe(200);
    expect((await tasks(p)).map((t) => t.task_id).sort()).toEqual(
      [keep, early].sort(),
    );
  });

  it('TR5 a series delete goes to the trash; done copies stay standalone; restore brings the series back', async () => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(A))
      .send({
        title: 'Feed the cat',
        priority: 'Low',
        status: 'Pending',
        project_id: projectId,
        isRecurring: true,
        repeat_every: 'Day',
        start_date: new Date().toISOString(),
      });
    expect(res.body.status).toBe('success');
    const [tpl] = await q<{ id: number; taskTemplate_id: string }>(
      `SELECT id, "taskTemplate_id" FROM task_template_entity WHERE title = 'Feed the cat'`,
    );
    const copies = await q<{ task_id: string }>(
      `SELECT task_id FROM task_instance_entity WHERE "templateId" = $1
        ORDER BY "occurrenceDate"`,
      [tpl.id],
    );
    expect(copies.length).toBeGreaterThan(2);
    await request(server())
      .patch(
        `/api/tasks/update-task-status/${copies[0].task_id}/status/Complete`,
      )
      .set(bearer(A))
      .expect(200);

    const del = await request(server())
      .delete(`/api/tasks/deleteRecurringTasks/${tpl.taskTemplate_id}`)
      .set(bearer(A));
    expect(del.body.status).toBe('success');
    const trashId = del.body.data.trash_id as string;
    const item = ((await list()).body.data.items as Row[]).find(
      (i) => i.id === trashId,
    );
    expect(item).toMatchObject({
      kind: 'series',
      title: 'Feed the cat',
      count: copies.length - 1,
      project_title: 'Garden',
    });
    const [done] = await q(
      `SELECT "templateId", "deletedAt" FROM task_instance_entity WHERE task_id = $1`,
      [copies[0].task_id],
    );
    expect(done).toEqual({ templateId: null, deletedAt: null });
    expect(
      (await tasks()).find((t) => t.task_id === copies[0].task_id),
    ).toBeDefined();
    expect(
      (await tasks()).filter((t) => t.title === 'Feed the cat').length,
    ).toBe(1);

    const r = await restore(trashId);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({
      kind: 'series',
      template_id: tpl.taskTemplate_id,
    });
    const live = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM task_instance_entity
        WHERE "templateId" = $1 AND "deletedAt" IS NULL`,
      [tpl.id],
    );
    // The done copy rejoins the series, so its date isn't made again.
    expect(live[0].n).toBe(copies.length);
    const [back] = await q(
      `SELECT "templateId", trash_id FROM task_instance_entity WHERE task_id = $1`,
      [copies[0].task_id],
    );
    expect(back).toEqual({ templateId: tpl.id, trash_id: null });
    const [t] = await q(
      `SELECT "deletedAt", trash_id FROM task_template_entity WHERE id = $1`,
      [tpl.id],
    );
    expect(t).toEqual({ deletedAt: null, trash_id: null });
  });

  it('TR5b a day deleted before the task stopped repeating comes back by itself', async () => {
    await create('Stretch', {
      isRecurring: true,
      repeat: { rrule: 'FREQ=DAILY', start: '2020-01-01' },
    });
    const copies = await q<{ task_id: string }>(
      `SELECT task_id FROM task_instance_entity WHERE title = 'Stretch'
        ORDER BY "occurrenceDate" LIMIT 2`,
    );
    const trashId = (await delTask(copies[1].task_id)).body.data
      .trash_id as string;
    await request(server())
      .patch(`/api/tasks/${copies[0].task_id}/repeat`)
      .set(bearer(A))
      .send({ rrule: null })
      .expect(200);
    expect((await restore(trashId)).status).toBe(200);
    expect(
      await q(
        `SELECT "templateId", "occurrenceDate", "deletedAt", trash_id
           FROM task_instance_entity WHERE task_id = $1`,
        [copies[1].task_id],
      ),
    ).toEqual([
      {
        templateId: null,
        occurrenceDate: null,
        deletedAt: null,
        trash_id: null,
      },
    ]);
    expect((await tasks()).map((t) => t.task_id)).toContain(copies[1].task_id);
  });

  it('TR6 a skipped day (?skip=true) never goes to the trash', async () => {
    const id = await create('Sweep porch');
    const del = await delTask(id, '?skip=true');
    expect(del.body.status).toBe('success');
    expect(del.body.data.trash_id).toBeNull();
    expect(
      await q(`SELECT 1 FROM trash_items WHERE task_id = $1`, [id]),
    ).toEqual([]);
    expect(
      await q(
        `SELECT ("deletedAt" IS NOT NULL) AS d FROM task_instance_entity WHERE task_id = $1`,
        [id],
      ),
    ).toEqual([{ d: true }]);
  });

  it('TR7 the purge removes entries older than 30 days; the internal route needs the secret', async () => {
    const id = await create('Old chore');
    const trashId = (await delTask(id)).body.data.trash_id as string;
    expect(await trash.purge()).toBe(0);

    const later = new Date(Date.now() + 31 * 86_400_000);
    jest.spyOn(trash, 'now').mockImplementation(() => new Date(later));
    // Past the age: hidden from the list and not restorable.
    expect(
      ((await list()).body.data.items as Row[]).map((i) => i.id),
    ).not.toContain(trashId);
    expect((await restore(trashId)).status).toBe(404);

    expect(
      (await request(server()).post('/api/internal/trash/purge')).status,
    ).toBe(403);
    const p = await request(server())
      .post('/api/internal/trash/purge')
      .set('X-Internal-Secret', SECRET);
    expect(p.status).toBe(200);
    expect(p.body.data.purged).toBeGreaterThanOrEqual(1);
    expect(
      await q(`SELECT 1 FROM task_instance_entity WHERE task_id = $1`, [id]),
    ).toEqual([]);
    expect(
      await q(`SELECT 1 FROM trash_items WHERE id = $1`, [trashId]),
    ).toEqual([]);
  });
});
