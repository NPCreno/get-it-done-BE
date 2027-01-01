/**
 * FEAT-31 files on a task through the real app: only the website adds them,
 * whoever may use the task sees them, who added one or the project's owner
 * removes it (to their trash, and back), rows count them, a comment carries
 * them, a series shares them, and the limits and the purge hold.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { TrashService } from '../src/trash/trash.service';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
const SECRET = 'files-int-secret-0123456789';
const F = API_CONTRACT.files;
type Row = Record<string, any>;

describe('files on a task (FEAT-31)', () => {
  let app: INestApplication;
  let O: TestUser;
  let A: TestUser;
  let S: TestUser;
  let P: string;
  const http = () => request(app.getHttpServer());

  const create = async (u: TestUser, extra: Row = {}): Promise<Row> => {
    const title = `t-${randomUUID()}`;
    const res = await http()
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        title,
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        project_id: P,
        ...extra,
      });
    expect(res.body.status).toBe('success');
    return (
      await q(
        `SELECT task_id, "templateId" FROM task_instance_entity WHERE title = $1 ORDER BY "occurrenceDate" LIMIT 1`,
        [title],
      )
    )[0];
  };
  const post = (
    u: TestUser,
    task_id: string,
    over: Row = {},
    secret = true,
  ) => {
    const id = over.id ?? randomUUID();
    const req = http().post('/api/task-files').set(bearer(u));
    if (secret) req.set('X-Internal-Secret', SECRET);
    return req.send({
      id,
      task_id,
      name: 'plan.png',
      mime: 'image/png',
      bytes: 1000,
      width: 40,
      height: 30,
      url: `https://s1.public.blob.vercel-storage.com/tasks/${u.user_id}/${id}.png`,
      ...over,
    });
  };
  const add = async (u: TestUser, task: string, over: Row = {}) => {
    const res = await post(u, task, over);
    expect(res.status).toBe(201);
    return res.body.data as Row;
  };
  const list = (u: TestUser, task: string) =>
    http().get(`/api/task-files/task/${task}`).set(bearer(u));
  const names = async (u: TestUser, task: string): Promise<string[]> =>
    (await list(u, task)).body.data.files.map((f: Row) => f.name);
  const remove = (u: TestUser, id: string) =>
    http().delete(`/api/task-files/${id}`).set(bearer(u));
  const source = (u: TestUser, id: string, secret = SECRET) =>
    http()
      .get(`/api/task-files/${id}/source`)
      .set(bearer(u))
      .set('X-Internal-Secret', secret);
  const describeIt = (task: string, text: string) =>
    q(`UPDATE task_instance_entity SET description = $2 WHERE task_id = $1`, [
      task,
      text,
    ]);
  const rowOf = async (u: TestUser, task: string): Promise<Row> =>
    (
      await http().get(`/api/tasks/getTasksByProj/${P}?${ALL}`).set(bearer(u))
    ).body.find((t: Row) => t.task_id === task);
  const comment = (u: TestUser, task: string, body: Row) =>
    http().post(`/api/task-comments/task/${task}`).set(bearer(u)).send(body);

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = SECRET;
    app = await createTestApp();
    O = await signupAndLogin(app, 'fileowner');
    A = await signupAndLogin(app, 'fileana');
    S = await signupAndLogin(app, 'filestranger');
  }, 60000);
  beforeEach(async () => {
    P = await createProject(app, O, 'Launch');
    expect((await addMember(app, O, P, A.username)).status).toBe(201);
  });
  afterAll(async () => {
    delete process.env.INTERNAL_API_SECRET;
    await app?.close();
  });

  it('TF1 added by the website only, in the contract shape; the same id twice is one file', async () => {
    const t = await create(O);
    expect((await post(A, t.task_id, {}, false)).status).toBe(403);
    const f = await add(A, t.task_id);
    expect(Object.keys(f).sort()).toEqual([...F.fields.file].sort());
    expect(f).toMatchObject({ username: A.username, can_remove: true });
    const url = `https://s1.public.blob.vercel-storage.com/tasks/${A.user_id}/${f.id}.png`;
    expect((await post(A, t.task_id, { id: f.id, url })).status).toBe(201);
    expect(
      (await post(A, t.task_id, { id: f.id, url: url + 'x' })).status,
    ).toBe(400);
    expect((await post(O, t.task_id, { id: f.id })).status).toBe(400);
    const res = await list(O, t.task_id);
    expect(res.body.data.files).toHaveLength(1);
    expect(Object.keys(res.body.data.storage).sort()).toEqual(
      [...F.fields.storage].sort(),
    );
    expect(JSON.stringify(res.body)).not.toContain('blob.vercel');
  });

  it("TF2 a stranger sees nothing; the bytes' address needs the secret", async () => {
    const t = await create(O);
    const f = await add(O, t.task_id);
    for (const res of [
      await post(S, t.task_id),
      await list(S, t.task_id),
      await source(S, f.id),
      await remove(S, f.id),
    ])
      expect(res.status).toBe(404);
    expect((await source(O, f.id, 'wrong')).status).toBe(403);
    const ok = await source(A, f.id);
    expect(ok.body.data).toMatchObject({ name: 'plan.png', mime: 'image/png' });
    expect(ok.body.data.url).toContain('/tasks/');
  });

  it('TF3 refuses a wrong type, size, name or address', async () => {
    const t = await create(O);
    for (const over of [
      { mime: 'text/html' },
      { mime: 'image/svg+xml' },
      { bytes: F.maxBytes + 1 },
      { bytes: 0 },
      { name: '' },
      { name: 'a\nb.png' },
      { url: 'https://evil.example/tasks/x/a.png' },
      {
        url: `https://s1.public.blob.vercel-storage.com/tasks/${A.user_id}/a.png`,
      },
    ])
      expect([over, (await post(O, t.task_id, over)).status]).toEqual([
        over,
        400,
      ]);
  });

  it("TF4 in the description's order, and the row counts them with its first picture", async () => {
    const t = await create(O);
    const a = await add(O, t.task_id, { name: 'a.png' });
    const b = await add(O, t.task_id, { name: 'b.png' });
    await add(O, t.task_id, { name: 'c.pdf', mime: 'application/pdf' });
    expect((await rowOf(A, t.task_id)).files).toEqual({
      count: 3,
      images: 2,
      first: a.id,
    });
    await describeIt(t.task_id, `x\n![b.png](file:${b.id})`);
    expect(await names(A, t.task_id)).toEqual(['b.png', 'a.png', 'c.pdf']);
    expect((await rowOf(A, t.task_id)).files.first).toBe(b.id);
    expect((await rowOf(O, (await create(O)).task_id)).files).toBeNull();
  });

  it('TF5 who added it or the owner removes it: to their trash, and back', async () => {
    const t = await create(O);
    const mine = await add(O, t.task_id, { name: 'owner.png' });
    const hers = await add(A, t.task_id, { name: 'ana.png' });
    const seen: Row[] = (await list(A, t.task_id)).body.data.files;
    expect(seen.map((f) => f.can_remove)).toEqual([false, true]);
    const no = await remove(A, mine.id);
    expect([no.status, no.body.message]).toEqual([
      403,
      F.messages.removeForbidden,
    ]);

    expect((await remove(O, hers.id)).body.data).toEqual({ id: hers.id });
    expect(await names(A, t.task_id)).toEqual(['owner.png']);
    expect((await source(A, hers.id)).status).toBe(404);
    const trash = (u: TestUser) => http().get('/api/trash').set(bearer(u));
    const item = (await trash(O)).body.data.items.find(
      (i: Row) => i.id === hers.id,
    );
    expect(Object.keys(item).sort()).toEqual(
      [...API_CONTRACT.trash.fields.item].sort(),
    );
    expect(item).toMatchObject({
      kind: 'file',
      title: 'ana.png',
      project_id: P,
      project_title: 'Launch',
    });
    expect((await trash(A)).body.data.items).toEqual([]);

    const back = (u: TestUser) =>
      http().post(`/api/trash/${hers.id}/restore`).set(bearer(u));
    expect((await back(A)).status).toBe(404);
    expect((await back(O)).body.data).toMatchObject({
      id: hers.id,
      kind: 'file',
      task_id: t.task_id,
    });
    expect(await names(A, t.task_id)).toEqual(['owner.png', 'ana.png']);

    // For good; and not while its task is in the trash.
    await remove(O, hers.id);
    await http().delete(`/api/tasks/${t.task_id}`).set(bearer(O));
    const gone = await back(O);
    expect([gone.status, gone.body.message]).toEqual([
      409,
      API_CONTRACT.trash.messages.taskInTrash,
    ]);
    const forever = await http().delete(`/api/trash/${hers.id}`).set(bearer(O));
    expect(forever.status).toBe(200);
    expect(
      await q(`SELECT 1 FROM task_files WHERE id = $1`, [hers.id]),
    ).toEqual([]);
  });

  it('TF6 a comment carries files: only its adder has them until it is sent', async () => {
    const t = await create(O);
    const f = await add(A, t.task_id, {
      name: 'n.pdf',
      mime: 'application/pdf',
      in_comment: true,
    });
    expect(await names(A, t.task_id)).toEqual([]);
    expect((await source(A, f.id)).status).toBe(200);
    expect((await source(O, f.id)).status).toBe(404);
    expect((await comment(A, t.task_id, { body: '' })).status).toBe(400);
    expect(
      (await comment(O, t.task_id, { body: '', files: [f.id] })).status,
    ).toBe(400);
    const sent = await comment(A, t.task_id, { body: '', files: [f.id] });
    expect(sent.status).toBe(201);
    expect(Object.keys(sent.body.data.files[0]).sort()).toEqual(
      [...F.fields.commentFile].sort(),
    );
    const [seen]: Row[] = (await list(O, t.task_id)).body.data.files;
    expect(seen).toMatchObject({ id: f.id, comment_id: sent.body.data.id });
    const row = await rowOf(O, t.task_id);
    expect(row.comments.last).toMatchObject({ body: '', files: 1 });
    expect(row.files).toEqual({ count: 1, images: 0, first: null });
    const note = (
      await http().get('/api/notifications').set(bearer(O))
    ).body.data.items.find((n: Row) => n.type === 'comment');
    expect(note.message).toBe('“Added a file”');
    // The comment goes, and its files with it; undo brings both back.
    const path = `/api/task-comments/${sent.body.data.id}`;
    await http().delete(path).set(bearer(A));
    expect(await names(O, t.task_id)).toEqual([]);
    expect((await source(O, f.id)).status).toBe(404);
    await http().post(`${path}/restore`).set(bearer(A));
    expect(await names(O, t.task_id)).toEqual(['n.pdf']);
    // One that wasn't sent is just gone.
    const draft = await add(A, t.task_id, { in_comment: true });
    await remove(A, draft.id);
    expect(
      await q(`SELECT 1 FROM task_files WHERE id = $1`, [draft.id]),
    ).toEqual([]);
  });

  it('TF7 a note from before the project was shared keeps its files private', async () => {
    const solo = await createProject(app, O, 'Solo');
    const t = await create(O, { project_id: solo });
    const f = await add(O, t.task_id, { in_comment: true });
    await comment(O, t.task_id, { body: 'mine', files: [f.id] });
    await addMember(app, O, solo, A.username);
    expect(await names(O, t.task_id)).toEqual(['plan.png']);
    expect(await names(A, t.task_id)).toEqual([]);
    expect((await source(A, f.id)).status).toBe(404);
  });

  it('TF8 on a series: the day it was added to, and every day whose text has it', async () => {
    const t = await create(O, {
      isRecurring: true,
      repeat: {
        rrule: 'FREQ=DAILY',
        start: new Date().toISOString().slice(0, 10),
      },
    });
    const days: { task_id: string }[] = await q(
      `SELECT task_id FROM task_instance_entity WHERE "templateId" = $1 AND task_id <> $2 ORDER BY "occurrenceDate"`,
      [t.templateId, t.task_id],
    );
    expect(days.length).toBeGreaterThan(0);
    const f = await add(O, t.task_id);
    expect(await names(O, t.task_id)).toEqual(['plan.png']);
    expect(await names(O, days[0].task_id)).toEqual([]);
    await describeIt(days[0].task_id, `![plan.png](file:${f.id})`);
    expect(await names(A, days[0].task_id)).toEqual(['plan.png']);
  });

  it('TF9 a task starts repeating: its files go with the series', async () => {
    const t = await create(O, {});
    const f = await add(O, t.task_id);
    const res = await http()
      .patch(`/api/tasks/${t.task_id}/repeat`)
      .set(bearer(O))
      .send({
        rrule: 'FREQ=DAILY',
        start: new Date().toISOString().slice(0, 10),
      });
    expect(res.status).toBe(200);
    const [row] = await q(
      `SELECT task_id, template_id FROM task_files WHERE id = $1`,
      [f.id],
    );
    expect(row.task_id).toBeNull();
    expect(row.template_id).not.toBeNull();
    expect((await source(A, f.id)).status).toBe(200);
    // It stops again: every file is on the task that goes on.
    const stop = await http()
      .patch(`/api/tasks/${t.task_id}/repeat`)
      .set(bearer(O))
      .send({ rrule: null });
    expect(stop.status).toBe(200);
    expect(await names(O, t.task_id)).toEqual(['plan.png']);
  });

  it('TF10 50 files on a task, and the storage of one person', async () => {
    const t = await create(O);
    await q(
      `INSERT INTO task_files (task_id, added_on, user_id, name, mime, bytes, url)
       SELECT $1, $1, $2, 'x.txt', 'text/plain', 1, 'u' || gen_random_uuid() FROM generate_series(1, $3)`,
      [t.task_id, O.user_id, F.perTask],
    );
    const full = await post(A, t.task_id);
    expect([full.status, full.body.message]).toEqual([
      400,
      F.messages.taskFull,
    ]);
    const other = await create(A, { project_id: undefined });
    await q(
      `INSERT INTO task_files (task_id, added_on, user_id, name, mime, bytes, url)
       SELECT $1, $1, $2, 'big.txt', 'text/plain', 2000000000, 'u' || gen_random_uuid() FROM generate_series(1, 2)`,
      [other.task_id, A.user_id],
    );
    const before = (await list(A, other.task_id)).body.data.storage;
    expect(before.limit).toBe(F.storageBytes);
    await q(
      `UPDATE task_files SET bytes = 2147483647 WHERE user_id = $1 AND name = 'big.txt'`,
      [A.user_id],
    );
    await q(
      `INSERT INTO task_files (task_id, added_on, user_id, name, mime, bytes, url)
       VALUES ($1, $1, $2, 'rest.txt', 'text/plain', $3, 'rest')`,
      [other.task_id, A.user_id, F.storageBytes - 2 * 2147483647 - 999],
    );
    const no = await post(A, other.task_id);
    expect([no.status, no.body.message]).toEqual([400, F.messages.storageFull]);
    const mine = (await http().get('/api/task-files').set(bearer(A))).body.data;
    expect(Object.keys(mine.files[0]).sort()).toEqual(
      [...F.fields.stored].sort(),
    );
    expect(mine.files[0]).toMatchObject({
      name: 'big.txt',
      trashed: false,
      task_id: other.task_id,
    });
    await q(`DELETE FROM task_files WHERE user_id = $1`, [A.user_id]);
  });

  it('TF11 the purge takes what is past its time; the sweep keeps what has a record', async () => {
    const t = await create(O);
    const old = await add(O, t.task_id);
    const fresh = await add(O, t.task_id);
    const draft = await add(O, t.task_id, { in_comment: true });
    await remove(O, old.id);
    await remove(O, fresh.id);
    await q(
      `UPDATE task_files SET deleted_at = now() - interval '31 days' WHERE id = $1`,
      [old.id],
    );
    await q(
      `UPDATE task_files SET created_at = now() - interval '2 days' WHERE id = $1`,
      [draft.id],
    );
    await app.get(TrashService, { strict: false }).purge();
    const left = await q(
      `SELECT id, url FROM task_files WHERE id = ANY($1::uuid[])`,
      [[old.id, fresh.id, draft.id]],
    );
    expect(left.map((r) => r.id)).toEqual([fresh.id]);
    const res = await http()
      .post('/api/internal/uploads/referenced')
      .set('X-Internal-Secret', SECRET)
      .send({ urls: [left[0].url, 'https://x/gone'] });
    expect(res.body.data.referenced).toEqual([left[0].url]);
  });
});
