/**
 * RD-5a (board 19): "Month in review" (GET /api/review/month/:user_id),
 * `leftToday` on GET /api/tasks/today/:user_id, and users.monthReviewSeen
 * through /api/users/me/preferences. The clock is pinned
 * (TaskDayService.now, AccountService.now); every expected number is
 * written by hand from the dataset below.
 *
 * NOW = 2030-12-10T12:00Z: Manila (UTC+8) 20:00 Dec 10. R's stored zone is
 * Asia/Manila; O's is null (UTC).
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { TaskDayService } from '../src/task/task-day.service';
import { AccountService } from '../src/user/account.service';
import { API_CONTRACT } from '../src/common/api-contract';
import { TZ_INVALID } from '../src/common/local-time';
import { MONTH_FUTURE, MONTH_INVALID } from '../src/task/local-days';
import {
  MONTH_REVIEW_SEEN_FUTURE,
  MONTH_REVIEW_SEEN_INVALID,
} from '../src/user/dto/account.dto';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

const NOW = new Date('2030-12-10T12:00:00.000Z');
/** Manila 00:30 Dec 1; UTC 16:30 Nov 30. */
const EDGE = new Date('2030-11-30T16:30:00.000Z');
const R_FIELDS = API_CONTRACT.review.fields;
const D = API_CONTRACT.dashboard.fields;
const sorted = (o: object) => Object.keys(o).sort();

describe('RD-5a month review, leftToday, monthReviewSeen (integration)', () => {
  let app: INestApplication;
  let R: TestUser; // stored zone Asia/Manila
  let O: TestUser; // owns the shared project; stored zone null = UTC
  let clock: Date;
  let alpha: string;
  let gone: string;
  let shared: string;
  let templateId: number;
  const server = () => app.getHttpServer();

  /** due: a `timestamp` (UTC wall time); completedAt: an instant. */
  const task = (
    id: string,
    user: string,
    opts: {
      completedAt?: string;
      due?: string;
      project?: string;
      assignee?: string;
      status?: string;
      template?: number;
      deleted?: boolean;
    } = {},
  ) =>
    q(
      `INSERT INTO task_instance_entity (task_id, user_id, project_id, title, priority, status, due_date, "createdAt", "updatedAt", "completedAt", assignee_id, "templateId", "deletedAt")
       VALUES ($1, $2, $3, $1, 'Low', $4, $5, '2020-01-01', '2020-01-01', $6, $7, $8, $9)`,
      [
        id,
        user,
        opts.project ?? null,
        opts.status ?? (opts.completedAt ? 'Complete' : 'Pending'),
        opts.due ?? null,
        opts.completedAt ?? null,
        opts.assignee ?? null,
        opts.template ?? null,
        opts.deleted ? '2030-12-01' : null,
      ],
    );
  const award = (user: string, key: string, at: string) =>
    q(
      `INSERT INTO user_awards (user_id, award_key, created_at) VALUES ($1, $2, $3)`,
      [user, key, at],
    );

  const review = (
    u: TestUser,
    id: string,
    query: Record<string, string> = {},
  ) =>
    request(server())
      .get(`/api/review/month/${id}`)
      .query(query)
      .set(bearer(u));
  const prefs = (u: TestUser) =>
    request(server()).get('/api/users/me/preferences').set(bearer(u));
  const patch = (u: TestUser, body: object) =>
    request(server())
      .patch('/api/users/me/preferences')
      .set(bearer(u))
      .send(body);

  beforeAll(async () => {
    app = await createTestApp();
    clock = NOW;
    jest.spyOn(app.get(TaskDayService), 'now').mockImplementation(() => clock);
    jest.spyOn(app.get(AccountService), 'now').mockImplementation(() => clock);

    R = await signupAndLogin(app, 'rd5r');
    O = await signupAndLogin(app, 'rd5o');
    await q(`UPDATE users SET "timeZone" = 'Asia/Manila' WHERE user_id = $1`, [
      R.user_id,
    ]);
    const U = R.user_id;

    alpha = await createProject(app, R, 'Alpha');
    gone = await createProject(app, R, 'Gone');
    shared = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, shared, R.username)).status).toBe(201);

    // --- November (Manila) ---
    // Manila 00:30 Nov 1 (UTC Oct 31 16:30): November in Manila, October in UTC.
    await task('r1', U, { completedAt: '2030-10-31T16:30:00Z' });
    await task('n2', U, {
      completedAt: '2030-11-02T04:00:00Z',
      project: alpha,
    });
    await task('n3', U, {
      completedAt: '2030-11-03T04:00:00Z',
      project: alpha,
    });
    // Assigned to R in O's project: R's.
    await task('sh', O.user_id, {
      completedAt: '2030-11-15T04:00:00Z',
      project: shared,
      assignee: R.user_id,
    });
    // Created by R, assigned to O: O's, not R's.
    await task('shO', U, {
      completedAt: '2030-11-15T05:00:00Z',
      project: shared,
      assignee: O.user_id,
    });
    await task('g1', U, { completedAt: '2030-11-20T04:00:00Z', project: gone });
    await task('g2', U, { completedAt: '2030-11-20T05:00:00Z', project: gone });
    await task('n29', U, {
      completedAt: '2030-11-29T04:00:00Z',
      project: alpha,
    });
    // Manila 23:30 Nov 30 (UTC 15:30 Nov 30).
    await task('r2', U, { completedAt: '2030-11-30T15:30:00Z' });
    // Manila 07:30 Dec 1 (UTC 23:30 Nov 30): December in Manila.
    await task('r3', U, { completedAt: '2030-11-30T23:30:00Z' });
    // Soft-deleted: never counts.
    await task('del', U, {
      completedAt: '2030-11-10T04:00:00Z',
      deleted: true,
    });
    // --- October (Manila): Oct 30 noon, Oct 31 23:30 (UTC 15:30) ---
    await task('o30', U, { completedAt: '2030-10-30T04:00:00Z' });
    await task('o31', U, { completedAt: '2030-10-31T15:30:00Z' });
    // Gone is deleted after its tasks were done: it keeps its name.
    await q(
      `UPDATE project_entity SET "deletedAt" = '2030-12-01' WHERE project_id = $1`,
      [gone],
    );

    // --- Awards ---
    // Manila 00:30 Nov 1: in November (Manila), October (UTC).
    await award(U, 'achievement:eq:1', '2030-10-31T16:30:00Z');
    await award(U, 'streak:eq:3:2030-11-01', '2030-11-03T04:00:00Z');
    await award(U, 'levelUp:eq:1', '2030-11-05T04:00:00Z');
    await award(U, 'achievement:eq:50', '2030-11-10T04:00:00Z');
    await award(U, 'milestone:every:10:50', '2030-11-10T04:00:01Z');
    // Manila 07:30 Dec 1: December (Manila), November (UTC).
    await award(U, 'milestone:every:10:10', '2030-11-30T23:30:00Z');
    await award(U, 'streak:eq:1:2030-10-30', '2030-10-30T04:00:00Z');

    // --- Today (Manila Dec 10 = UTC Dec 9 16:00 .. Dec 10 16:00) ---
    templateId = (
      await q<{ id: number }>(
        `INSERT INTO task_template_entity (user_id, "taskTemplate_id", title, repeat_every, start_date)
         VALUES ($1, 'TMP-rd5', 'Daily', 'Day', '2030-12-01') RETURNING id`,
        [U],
      )
    )[0].id;
    // Manila 17:00, 09:00, 17:00 (title order), 23:59 (recurring).
    await task('Run', U, { due: '2030-12-10 09:00:00' });
    await task('Zeta', U, { due: '2030-12-10 01:00:00' });
    await task('Apple', U, { due: '2030-12-10 09:00:00', status: 'Overdue' });
    await task('Daily', U, {
      due: '2030-12-10 15:59:00',
      template: templateId,
    });
    // Due today, done today: done, not left.
    await task('Done', U, {
      due: '2030-12-10 02:00:00',
      completedAt: '2030-12-10T03:00:00Z',
    });
    // Due yesterday (Manila Dec 9 17:00): not left.
    await task('Yesterday', U, { due: '2030-12-09 09:00:00' });
    // Manila Dec 11 00:30: tomorrow.
    await task('Tomorrow', U, { due: '2030-12-10 16:30:00' });
    // Assigned to R in O's project, Manila 20:00.
    await task('Assigned', O.user_id, {
      due: '2030-12-10 12:00:00',
      project: shared,
      assignee: R.user_id,
    });
    // R created it, O is responsible.
    await task('Theirs', U, {
      due: '2030-12-10 12:00:00',
      project: shared,
      assignee: O.user_id,
    });
    await task('Deleted', U, { due: '2030-12-10 12:00:00', deleted: true });
  }, 60000);

  afterEach(() => {
    clock = NOW;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('GET /api/review/month/:user_id', () => {
    it('RV1 November in Manila: totals, days, runs, projects, awards', async () => {
      const res = await review(R, R.user_id, { month: '2030-11' });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body)).toEqual(['status', 'data']);
      expect(res.body.data).toEqual({
        month: '2030-11',
        daysInMonth: 30,
        days: [
          { date: '2030-11-01', count: 1 },
          { date: '2030-11-02', count: 1 },
          { date: '2030-11-03', count: 1 },
          { date: '2030-11-15', count: 1 },
          { date: '2030-11-20', count: 2 },
          { date: '2030-11-29', count: 1 },
          { date: '2030-11-30', count: 1 },
        ],
        total: 8,
        activeDays: 7,
        bestDay: { date: '2030-11-20', count: 2 },
        // Oct 30 - Nov 3 is one run, but only Nov 1-3 is inside the month.
        longestRun: 3,
        previous: { month: '2030-10', total: 2 },
        projects: [
          { project_id: alpha, name: 'Alpha', count: 3 },
          { project_id: gone, name: 'Gone', count: 2 },
          { project_id: shared, name: 'Shared', count: 1 },
          { project_id: null, name: null, count: 2 },
        ],
        awards: [
          {
            key: 'achievement:eq:1',
            label: 'First task done',
            earnedAt: '2030-10-31T16:30:00.000Z',
          },
          {
            key: 'streak:eq:3:2030-11-01',
            label: '3-day streak',
            earnedAt: '2030-11-03T04:00:00.000Z',
          },
          {
            key: 'achievement:eq:50',
            label: '50 tasks done',
            earnedAt: '2030-11-10T04:00:00.000Z',
          },
        ],
      });
      expect(sorted(res.body.data)).toEqual([...R_FIELDS.month].sort());
      expect(sorted(res.body.data.previous)).toEqual(
        [...R_FIELDS.previous].sort(),
      );
      expect(sorted(res.body.data.projects[0])).toEqual(
        [...R_FIELDS.project].sort(),
      );
      expect(sorted(res.body.data.awards[0])).toEqual(
        [...R_FIELDS.award].sort(),
      );
      // The same days and totals as R6a's month route.
      const month = await request(server())
        .get(`/api/tasks/month/${R.user_id}`)
        .query({ month: '2030-11' })
        .set(bearer(R));
      const { days, total, activeDays, bestDay } = res.body.data;
      expect(month.body.data).toEqual({
        month: '2030-11',
        days,
        total,
        activeDays,
        bestDay,
      });
    });

    it('RV2 tz overrides the stored zone (UTC moves the 23:30 edges)', async () => {
      const res = await review(R, R.user_id, { month: '2030-11', tz: 'UTC' });
      expect(res.status).toBe(200);
      const d = res.body.data;
      // r1 leaves (Oct 31 UTC), r3 joins (Nov 30 UTC).
      expect(d.total).toBe(8);
      expect(d.days[0]).toEqual({ date: '2030-11-02', count: 1 });
      expect(d.days[d.days.length - 1]).toEqual({
        date: '2030-11-30',
        count: 2,
      });
      expect(d.longestRun).toBe(2);
      // October in UTC: o30, o31, r1.
      expect(d.previous).toEqual({ month: '2030-10', total: 3 });
      expect(d.projects[d.projects.length - 1]).toEqual({
        project_id: null,
        name: null,
        count: 2,
      });
      expect(d.awards.map((a: any) => a.key)).toEqual([
        'streak:eq:3:2030-11-01',
        'achievement:eq:50',
        'milestone:every:10:10',
      ]);
      expect(d.awards[2].label).toBe('10 tasks done');
    });

    it('RV3 the current month counts the days so far; empty lists', async () => {
      const dec = await review(R, R.user_id, { month: '2030-12' });
      expect(dec.status).toBe(200);
      expect(dec.body.data).toMatchObject({
        month: '2030-12',
        daysInMonth: 10,
        total: 2, // r3 (Dec 1), Done (Dec 10)
        longestRun: 1,
        previous: { month: '2030-11', total: 8 },
        projects: [{ project_id: null, name: null, count: 2 }],
        awards: [
          {
            key: 'milestone:every:10:10',
            label: '10 tasks done',
            earnedAt: '2030-11-30T23:30:00.000Z',
          },
        ],
      });
      const empty = await review(O, O.user_id, { month: '2030-09' });
      expect(empty.body.data).toEqual({
        month: '2030-09',
        daysInMonth: 30,
        days: [],
        total: 0,
        activeDays: 0,
        bestDay: null,
        longestRun: 0,
        previous: { month: '2030-08', total: 0 },
        projects: [],
        awards: [],
      });
    });

    it('RV4 at 00:30 Dec 1 in Manila, December is the current month there only', async () => {
      clock = EDGE;
      const manila = await review(R, R.user_id, { month: '2030-12' });
      expect(manila.status).toBe(200);
      expect(manila.body.data.daysInMonth).toBe(1);
      const utc = await review(R, R.user_id, { month: '2030-12', tz: 'UTC' });
      expect(utc.status).toBe(400);
      expect(utc.body.message).toBe(MONTH_FUTURE);
      const nov = await review(R, R.user_id, { month: '2030-11', tz: 'UTC' });
      expect(nov.body.data.daysInMonth).toBe(30);
    });

    it('RV5 400 for a bad or future month and a bad tz; 401 for others', async () => {
      for (const month of ['2030-13', '2030-1', 'x', '']) {
        const res = await review(R, R.user_id, { month });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(MONTH_INVALID);
      }
      const none = await request(server())
        .get(`/api/review/month/${R.user_id}`)
        .set(bearer(R));
      expect(none.status).toBe(400);
      expect(none.body.message).toBe(MONTH_INVALID);
      const future = await review(R, R.user_id, { month: '2031-01' });
      expect(future.status).toBe(400);
      expect(future.body.message).toBe(MONTH_FUTURE);
      const tz = await review(R, R.user_id, {
        month: '2030-11',
        tz: 'Mars/Olympus',
      });
      expect(tz.status).toBe(400);
      expect(tz.body.message).toBe(TZ_INVALID);
      expect((await review(O, R.user_id, { month: '2030-11' })).status).toBe(
        401,
      );
      expect(
        (
          await request(server())
            .get(`/api/review/month/${R.user_id}`)
            .query({ month: '2030-11' })
        ).status,
      ).toBe(401);
    });
  });

  describe('GET /api/tasks/today/:user_id leftToday', () => {
    it('LT1 due today and not done, by due date then title; recurring flag', async () => {
      const res = await request(server())
        .get(`/api/tasks/today/${R.user_id}`)
        .set(bearer(R));
      expect(res.status).toBe(200);
      expect(sorted(res.body.data)).toEqual([...D.today].sort());
      expect(res.body.data.leftToday).toEqual([
        {
          task_id: 'Zeta',
          title: 'Zeta',
          due_date: '2030-12-10T01:00:00.000Z',
          recurring: false,
        },
        {
          task_id: 'Apple',
          title: 'Apple',
          due_date: '2030-12-10T09:00:00.000Z',
          recurring: false,
        },
        {
          task_id: 'Run',
          title: 'Run',
          due_date: '2030-12-10T09:00:00.000Z',
          recurring: false,
        },
        {
          task_id: 'Assigned',
          title: 'Assigned',
          due_date: '2030-12-10T12:00:00.000Z',
          recurring: false,
        },
        {
          task_id: 'Daily',
          title: 'Daily',
          due_date: '2030-12-10T15:59:00.000Z',
          recurring: true,
        },
      ]);
      expect(sorted(res.body.data.leftToday[0])).toEqual(
        [...D.todayLeft].sort(),
      );
      expect(res.body.data.doneToday.map((t: any) => t.task_id)).toEqual([
        'Done',
      ]);
      // Left (5) + Done: the planned rule, each task once.
      expect(res.body.data.plannedCount).toBe(6);
      expect(res.body.data.doneCount).toBe(1);
    });

    it('LT2 the bounds follow tz; O sees the task R created for them', async () => {
      // tz=UTC: today is Dec 10 UTC, so Tomorrow (16:30 UTC) is today and
      // Zeta (01:00) too; Yesterday (Dec 9 09:00 UTC) is not.
      const utc = await request(server())
        .get(`/api/tasks/today/${R.user_id}`)
        .query({ tz: 'UTC' })
        .set(bearer(R));
      expect(utc.body.data.leftToday.map((t: any) => t.task_id)).toEqual([
        'Zeta',
        'Apple',
        'Run',
        'Assigned',
        'Daily',
        'Tomorrow',
      ]);
      const o = await request(server())
        .get(`/api/tasks/today/${O.user_id}`)
        .set(bearer(O));
      expect(o.body.data.leftToday.map((t: any) => t.task_id)).toEqual([
        'Theirs',
      ]);
    });
  });

  describe('monthReviewSeen (preferences)', () => {
    it('MS1 null by default; set, read back, reset; not an identity change', async () => {
      const before = await prefs(R);
      expect(before.body.data.monthReviewSeen).toBeNull();
      expect(sorted(before.body.data)).toEqual(
        [...API_CONTRACT.account.fields.preferences].sort(),
      );
      const set = await patch(R, { monthReviewSeen: '2030-12' });
      expect(set.status).toBe(200);
      expect(set.body.data).toEqual({
        ...before.body.data,
        monthReviewSeen: '2030-12',
      });
      expect((await prefs(R)).body.data.monthReviewSeen).toBe('2030-12');
      expect(
        (await patch(R, { monthReviewSeen: '2030-11' })).body.data
          .monthReviewSeen,
      ).toBe('2030-11');
      expect(
        (await patch(R, { monthReviewSeen: null })).body.data.monthReviewSeen,
      ).toBeNull();
      const row = await q(
        `SELECT "identityChangedAt" FROM users WHERE user_id = $1`,
        [R.user_id],
      );
      expect(row[0].identityChangedAt).toBeNull();
    });

    it('MS2 malformed is 400 (array message); nothing changes', async () => {
      await patch(R, { monthReviewSeen: '2030-10' });
      for (const value of [
        '2030-13',
        '2030-1',
        '2030-11-01',
        203011,
        true,
        '',
      ]) {
        const res = await patch(R, { monthReviewSeen: value });
        expect(res.status).toBe(400);
        expect(res.body.message).toEqual([MONTH_REVIEW_SEEN_INVALID]);
      }
      expect((await prefs(R)).body.data.monthReviewSeen).toBe('2030-10');
    });

    it('MS3 after the current month in the user zone is 400', async () => {
      const res = await patch(R, { monthReviewSeen: '2031-01' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(MONTH_REVIEW_SEEN_FUTURE);
      expect((await prefs(R)).body.data.monthReviewSeen).toBe('2030-10');

      // 00:30 Dec 1 in Manila is still November in UTC.
      clock = EDGE;
      expect((await patch(R, { monthReviewSeen: '2030-12' })).status).toBe(200);
      const utc = await patch(O, { monthReviewSeen: '2030-12' });
      expect(utc.status).toBe(400);
      expect(utc.body.message).toBe(MONTH_REVIEW_SEEN_FUTURE);
      // A zone sent in the same body decides.
      const both = await patch(O, {
        timeZone: 'Asia/Manila',
        monthReviewSeen: '2030-12',
      });
      expect(both.status).toBe(200);
      expect(both.body.data).toMatchObject({
        timeZone: 'Asia/Manila',
        monthReviewSeen: '2030-12',
      });
    });
  });
});
