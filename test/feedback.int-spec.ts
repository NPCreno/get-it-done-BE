/**
 * FEAT-06 POST /api/feedback through the real app: 201 with the stored row's
 * id, the token's user (never the body's), 400 for a bad body, 401 without a
 * token, the hourly limit, and the rows cascade with the account.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { API_CONTRACT } from '../src/common/api-contract';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

describe('Feedback (FEAT-06)', () => {
  let app: INestApplication;
  let u: TestUser;
  const server = () => app.getHttpServer();
  const send = (body: object, user: TestUser | null = u) => {
    const r = request(server()).post('/api/feedback');
    return user ? r.set(bearer(user)).send(body) : r.send(body);
  };

  beforeAll(async () => {
    app = await createTestApp();
    u = await signupAndLogin(app, `fb${Date.now() % 1e9}`);
  });
  afterAll(async () => {
    await app.close();
  });

  it('FB1 201 stores the row for the token user', async () => {
    const res = await send({
      category: 'bug',
      message: '  The timer stops when I switch tabs.  ',
      page: '/dashboard',
      user_id: 'someone-else',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'success',
      message: API_CONTRACT.feedback.messages.received,
    });
    expect(Object.keys(res.body.data).sort()).toEqual(
      [...API_CONTRACT.feedback.fields.created].sort(),
    );
    const rows = await q(
      `SELECT user_id, category, message, page FROM feedback WHERE id = $1`,
      [res.body.data.id],
    );
    expect(rows).toEqual([
      {
        user_id: u.user_id,
        category: 'bug',
        message: 'The timer stops when I switch tabs.',
        page: '/dashboard',
      },
    ]);
  });

  it('FB2 page is optional', async () => {
    const res = await send({ category: 'other', message: 'Nice app' });
    expect(res.status).toBe(201);
    const [row] = await q(`SELECT page FROM feedback WHERE id = $1`, [
      res.body.data.id,
    ]);
    expect(row.page).toBeNull();
  });

  it('FB3 400 for a bad body; 401 without a token', async () => {
    expect((await send({ category: 'praise', message: 'hello' })).status).toBe(
      400,
    );
    expect((await send({ category: 'idea', message: ' a ' })).status).toBe(400);
    expect(
      (await send({ category: 'idea', message: 'hello', page: 'http://x' }))
        .status,
    ).toBe(400);
    expect(
      (await send({ category: 'idea', message: 'hello' }, null)).status,
    ).toBe(401);
  });
});

describe('Feedback limit and cascade (FEAT-06)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp({});
  });
  afterAll(async () => {
    await app.close();
  });

  it('FB4 the 11th in an hour is 429 with Retry-After; rows go with the user', async () => {
    const v = await signupAndLogin(app, `fl${Date.now() % 1e9}`);
    const body = { category: 'idea', message: 'One more idea' };
    for (let i = 0; i < API_CONTRACT.feedback.perHour; i++) {
      const ok = await request(server())
        .post('/api/feedback')
        .set(bearer(v))
        .send(body);
      expect(ok.status).toBe(201);
    }
    const capped = await request(server())
      .post('/api/feedback')
      .set(bearer(v))
      .send(body);
    expect(capped.status).toBe(429);
    expect(Number(capped.headers['retry-after'])).toBeGreaterThan(0);

    await q(`DELETE FROM users WHERE user_id = $1`, [v.user_id]);
    expect(
      await q(`SELECT count(*)::int AS n FROM feedback WHERE user_id = $1`, [
        v.user_id,
      ]),
    ).toEqual([{ n: 0 }]);
  });
});
