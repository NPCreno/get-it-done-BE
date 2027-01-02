/**
 * FEAT-33 a task's first day through the real app: who may set it, that it
 * never stands after the due date or without one, where rows carry it, the
 * history line, and a task that starts repeating.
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

const ALL =
  'startDate=2000-01-01T00:00:00.000Z&endDate=2100-01-01T00:00:00.000Z';
const day = (d: number, time = '00:00:00') => `2031-01-0${d}T${time}.000Z`;
type Row = Record<string, any>;

describe('a start day on a task (FEAT-33)', () => {
  let app: INestApplication;
  let O: TestUser;
  let A: TestUser;
  let S: TestUser;
  let P: string;
  const http = () => request(app.getHttpServer());
  const create = async (extra: Row = {}) => {
    const title = `T ${randomUUID().slice(0, 8)}`;
    const res = await http()
      .post('/api/tasks/create')
      .set(bearer(O))
      .send({
        title,
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        project_id: P,
        due_date: day(8, '17:00:00'),
        ...extra,
      });
    return res.body as Row;
  };
  const made = async (extra: Row = {}) => {
    const body = await create(extra);
    expect(body.status).toBe('success');
    return body.data.task_id as string;
  };
  const patch = (u: TestUser, id: string, body: Row) =>
    http().patch(`/api/tasks/${id}`).set(bearer(u)).send(body);
  const rowOf = async (id: string) =>
    (
      await http().get(`/api/tasks/getTasksByProj/${P}?${ALL}`).set(bearer(O))
    ).body.find((t: Row) => t.task_id === id) as Row;
  const kinds = (id: string) =>
    queryDb<Row>(
      BASE_URL,
      API_TEST_DB,
      `SELECT kind, "from", "to" FROM task_activity WHERE task_id = $1 ORDER BY created_at`,
      [id],
    );

  beforeAll(async () => {
    app = await createTestApp();
    O = await signupAndLogin(app, 'startowner');
    A = await signupAndLogin(app, 'startmember');
    S = await signupAndLogin(app, 'startstranger');
    P = await createProject(app, O, 'Plan');
    await addMember(app, O, P, A.username);
  });
  afterAll(() => app.close());

  it('TS1 create with a start; rows carry it; a start after the due date makes nothing', async () => {
    const id = await made({ start_date: day(4) });
    expect(await rowOf(id)).toMatchObject({
      start_date: day(4),
      due_date: day(8, '17:00:00'),
    });
    expect((await rowOf(await made())).start_date).toBeNull();
    const title = `Late ${randomUUID().slice(0, 8)}`;
    for (const bad of [
      { title, start_date: day(9) },
      { title, start_date: day(4), due_date: undefined },
    ])
      expect(await create(bad)).toMatchObject({
        status: 'error',
        error: API_CONTRACT.tasks.messages.badStart,
      });
    expect(
      await queryDb(
        BASE_URL,
        API_TEST_DB,
        `SELECT 1 FROM task_instance_entity WHERE title = $1`,
        [title],
      ),
    ).toEqual([]);
  });

  it('TS2 a member sets, moves and clears it; a stranger gets 404', async () => {
    const id = await made();
    expect((await patch(S, id, { start_date: day(4) })).status).toBe(404);
    const set = await patch(A, id, { start_date: day(4) });
    expect(set.body.data.start_date).toBe(day(4));
    await patch(A, id, { start_date: day(6), due_date: day(9) });
    expect(await rowOf(id)).toMatchObject({
      start_date: day(6),
      due_date: day(9),
    });
    await patch(A, id, { start_date: null });
    expect(await rowOf(id)).toMatchObject({
      start_date: null,
      due_date: day(9),
    });
    expect((await patch(A, id, { start_date: 'soon' })).status).toBe(400);
  });

  it('TS3 an impossible start changes nothing', async () => {
    const id = await made({ start_date: day(4) });
    for (const body of [
      { start_date: day(9) },
      { start_date: day(5), due_date: null },
      { start_date: day(5), due_date: day(2), title: 'Other' },
    ])
      expect((await patch(O, id, body)).body).toMatchObject({
        status: 'error',
        error: API_CONTRACT.tasks.messages.badStart,
      });
    const row = await rowOf(id);
    expect(row).toMatchObject({
      start_date: day(4),
      due_date: day(8, '17:00:00'),
    });
    expect(row.title).not.toBe('Other');
  });

  it('TS4 a due date moved before the start, or cleared, drops it; the same day stands', async () => {
    const id = await made({ start_date: day(4) });
    await patch(O, id, { due_date: day(4, '09:00:00') });
    expect((await rowOf(id)).start_date).toBe(day(4));
    await patch(O, id, { due_date: day(3) });
    expect(await rowOf(id)).toMatchObject({
      start_date: null,
      due_date: day(3),
    });
    await patch(O, id, { start_date: day(2) });
    await patch(O, id, { due_date: null });
    expect(await rowOf(id)).toMatchObject({ start_date: null, due_date: null });
  });

  it('TS5 one history line says both days; taking it back leaves none', async () => {
    const id = await made();
    await patch(O, id, { start_date: day(4) });
    await patch(O, id, { start_date: day(5), due_date: day(9) });
    expect(await kinds(id)).toEqual([
      {
        kind: 'dates',
        from: { start: null, due: day(8, '17:00:00') },
        to: { start: day(5), due: day(9) },
      },
    ]);
    await patch(O, id, { start_date: null, due_date: day(8, '17:00:00') });
    expect(await kinds(id)).toEqual([]);
  });

  it('TS6 starting to repeat on another day drops it', async () => {
    const id = await made({ start_date: day(4) });
    const res = await http()
      .patch(`/api/tasks/${id}/repeat`)
      .set(bearer(O))
      .send({ rrule: 'FREQ=DAILY', start: '2031-01-02' });
    expect(res.status).toBe(200);
    const rows = await queryDb<Row>(
      BASE_URL,
      API_TEST_DB,
      `SELECT start_date FROM task_instance_entity
        WHERE "templateId" = (SELECT "templateId" FROM task_instance_entity WHERE task_id = $1)`,
      [id],
    );
    expect(rows).toEqual([{ start_date: null }]);
  });
});
