/**
 * R4a: /api/users/me — preferences, password change, self-delete and the
 * 30-day purge.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { AccountMaintenanceService } from '../src/user/account-maintenance.service';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

describe('account (R4a)', () => {
  let app: INestApplication;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });

  const prefs = (u: TestUser) =>
    request(server()).get('/api/users/me/preferences').set(bearer(u));
  const patch = (u: TestUser, body: unknown) =>
    request(server())
      .patch('/api/users/me/preferences')
      .set(bearer(u))
      .send(body as object);
  const changePassword = (u: TestUser, body: unknown) =>
    request(server())
      .post('/api/users/me/password')
      .set(bearer(u))
      .send(body as object);
  const login = (username: string, password: string) =>
    request(server())
      .post('/api/user/loginUsername')
      .send({ username, password });
  const refresh = (token: string) =>
    request(server()).post('/api/auth/refresh').send({ refreshToken: token });

  describe('preferences', () => {
    it('P1 401 without a token; defaults for a new account', async () => {
      expect(
        (await request(server()).get('/api/users/me/preferences')).status,
      ).toBe(401);
      const u = await signupAndLogin(app, 'prefs1');
      const res = await prefs(u);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body)).toEqual(['status', 'data']);
      const { createdAt, ...rest } = res.body.data;
      expect(rest).toEqual({
        notifyTaskReminders: true,
        notifyFocusFinished: true,
        notifyDailySummary: true,
        notifyWeeklyRecap: false,
        timeZone: null,
        passwordChangedAt: null,
        monthReviewSeen: null,
        dashboardMode: null,
        shortcuts: null,
      });
      expect(Object.keys(res.body.data)).toEqual([
        'notifyTaskReminders',
        'notifyFocusFinished',
        'notifyDailySummary',
        'notifyWeeklyRecap',
        'timeZone',
        'passwordChangedAt',
        'createdAt',
        'monthReviewSeen',
        'dashboardMode',
        'shortcuts',
      ]);
      expect(createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      // The old user responses do not change.
      const user = await request(server())
        .get(`/api/user/get/${u.user_id}`)
        .set(bearer(u));
      expect(user.body).not.toHaveProperty('notifyTaskReminders');
      expect(user.body).not.toHaveProperty('timeZone');
    });

    it('P2 PATCH a subset; not an identity change; bad values are 400', async () => {
      const u = await signupAndLogin(app, 'prefs2');
      const before = (
        await q(`SELECT "identityChangedAt" FROM users WHERE user_id = $1`, [
          u.user_id,
        ])
      )[0].identityChangedAt as Date;
      const res = await patch(u, {
        notifyDailySummary: false,
        notifyWeeklyRecap: true,
        timeZone: 'Asia/Manila',
        role: 'admin',
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        notifyTaskReminders: true,
        notifyDailySummary: false,
        notifyWeeklyRecap: true,
        timeZone: 'Asia/Manila',
      });
      expect((await prefs(u)).body.data).toEqual(res.body.data);
      const row = (
        await q(
          `SELECT role, "identityChangedAt" FROM users WHERE user_id = $1`,
          [u.user_id],
        )
      )[0];
      expect(row.role).toBe('standard');
      expect(new Date(row.identityChangedAt).getTime()).toBe(
        new Date(before).getTime(),
      );

      for (const bad of [
        { timeZone: 'Mars/Base' },
        { notifyTaskReminders: null },
        { notifyFocusFinished: 'false' },
      ]) {
        const r = await patch(u, bad);
        expect(r.status).toBe(400);
      }
      const tz = await patch(u, { timeZone: 'Mars/Base' });
      expect(tz.body.message).toEqual([
        'timeZone must be an IANA time zone name, like Asia/Manila.',
      ]);
      expect(
        (await patch(u, { timeZone: null })).body.data.timeZone,
      ).toBeNull();
      expect((await patch(u, {})).status).toBe(200);
    });
  });

  describe('password', () => {
    it('W1 a wrong current password is 400 and never locks the login', async () => {
      const u = await signupAndLogin(app, 'pw1');
      for (let i = 0; i < 6; i++) {
        const r = await changePassword(u, {
          currentPassword: 'wrong-one-1',
          newPassword: 'another99',
        });
        expect(r.status).toBe(400);
        expect(r.body.message).toBe("Your current password isn't right.");
      }
      expect((await login(u.username, u.password)).status).toBe(201);
      const bad = await changePassword(u, {
        currentPassword: u.password,
        newPassword: 'nodigits',
      });
      expect(bad.status).toBe(400);
    });

    it('W2 success: other sessions end, this one stays, no six-month rule', async () => {
      const u = await signupAndLogin(app, 'pw2');
      const other = (await login(u.username, u.password)).body.data;
      const res = await changePassword(u, {
        currentPassword: u.password,
        newPassword: 'another99',
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'success',
        data: {
          passwordChangedAt: expect.stringMatching(/Z$/),
          otherSessionsEnded: 1,
        },
      });
      expect((await prefs(u)).body.data.passwordChangedAt).toBe(
        res.body.data.passwordChangedAt,
      );
      expect((await refresh(other.refresh_token)).status).toBe(401);
      const mine = await refresh(u.refresh);
      expect(mine.status).toBe(200);
      expect((await login(u.username, u.password)).status).toBe(401);
      expect((await login(u.username, 'another99')).status).toBe(201);
      // Again right away (no six-month rule), with the rotated token's session.
      const again = await changePassword(
        { ...u, access: mine.body.data.access_token },
        { currentPassword: 'another99', newPassword: 'third999' },
      );
      expect(again.status).toBe(200);
      // A name change still follows the six-month rule on its own clock:
      // a new account renames once (BUG-10), then it is locked.
      const rename = (fullname: string) =>
        request(server())
          .patch(`/api/user/update/${u.user_id}`)
          .set(bearer(u))
          .send({ fullname });
      expect((await rename('First Name')).status).toBe(200);
      expect((await rename('Too Soon')).status).toBe(400);
    });

    it('W3 PATCH /api/user/update with a password is 400', async () => {
      const u = await signupAndLogin(app, 'pw3');
      const res = await request(server())
        .patch(`/api/user/update/${u.user_id}`)
        .set(bearer(u))
        .send({ password: 'another99' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Use the change-password form.');
      expect((await login(u.username, u.password)).status).toBe(201);
    });
  });

  describe('delete', () => {
    it('D1 a wrong password is 400 and changes nothing', async () => {
      const u = await signupAndLogin(app, 'del1');
      const res = await request(server())
        .post('/api/users/me/delete')
        .set(bearer(u))
        .send({ password: 'wrong-one-1' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("That password isn't right.");
      expect((await prefs(u)).status).toBe(200);
    });

    it('D2 success: login fails, tokens revoked, shared projects left; purge after 30 days', async () => {
      const owner = await signupAndLogin(app, 'del_owner');
      const u = await signupAndLogin(app, 'del2');
      const proj = await request(server())
        .post('/api/projects/create')
        .set(bearer(owner))
        .send({ title: 'Shared one', color: '#336699', colorLabel: 'Blue' });
      const pid = proj.body.data.project_id as string;
      await request(server())
        .post(`/api/chat/projects/${pid}/members`)
        .set(bearer(owner))
        .send({ username: u.username });
      const task = await request(server())
        .post('/api/tasks/create')
        .set(bearer(u))
        .send({
          title: 'Mine in theirs',
          priority: 'Low',
          status: 'Pending',
          isRecurring: false,
          project_id: pid,
        });
      const pat = await request(server())
        .post('/api/tokens')
        .set(bearer(u))
        .send({ name: 'laptop', expires_in_days: 30 });
      expect(pat.status).toBe(201);
      const ownProject = await request(server())
        .post('/api/projects/create')
        .set(bearer(u))
        .send({ title: 'Own one', color: '#336699', colorLabel: 'Blue' });

      const res = await request(server())
        .post('/api/users/me/delete')
        .set(bearer(u))
        .send({ password: u.password });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'success',
        data: {
          deletedAt: expect.stringMatching(/Z$/),
          purgeAfter: expect.stringMatching(/Z$/),
        },
      });
      const deletedAt = new Date(res.body.data.deletedAt);
      expect(
        new Date(res.body.data.purgeAfter).getTime() - deletedAt.getTime(),
      ).toBe(30 * 86_400_000);

      expect((await login(u.username, u.password)).status).toBe(401);
      expect((await refresh(u.refresh)).status).toBe(401);
      expect((await prefs(u)).status).toBe(404);
      const tokens = await q(
        `SELECT revoked_at FROM personal_access_tokens WHERE user_id = $1`,
        [u.user_id],
      );
      expect(tokens).toHaveLength(1);
      expect(tokens[0].revoked_at).not.toBeNull();
      expect(
        await q(`SELECT 1 FROM project_members WHERE user_id = $1`, [
          u.user_id,
        ]),
      ).toEqual([]);
      const t = (
        await q(
          `SELECT assignee_id FROM task_instance_entity WHERE task_id = $1`,
          [task.body.data.task_id],
        )
      )[0];
      expect(t.assignee_id).toBe(owner.user_id);

      const purge = app.get(AccountMaintenanceService);
      expect(
        await purge.purge(new Date(deletedAt.getTime() + 29 * 86_400_000)),
      ).toBe(0);
      expect(
        await q(`SELECT 1 FROM users WHERE user_id = $1`, [u.user_id]),
      ).toHaveLength(1);
      expect(
        await purge.purge(new Date(deletedAt.getTime() + 31 * 86_400_000)),
      ).toBe(1);
      expect(
        await q(`SELECT 1 FROM users WHERE user_id = $1`, [u.user_id]),
      ).toEqual([]);
      expect(
        await q(`SELECT 1 FROM project_entity WHERE project_id = $1`, [
          ownProject.body.data.project_id,
        ]),
      ).toEqual([]);
      // The owner and their project stay.
      expect(
        await q(`SELECT 1 FROM project_entity WHERE project_id = $1`, [pid]),
      ).toHaveLength(1);
      expect((await login(owner.username, owner.password)).status).toBe(201);
    });
  });
});
