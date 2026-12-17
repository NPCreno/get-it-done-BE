/**
 * R6a (board 18, roadmap Phase 4): the dashboard counts completions by the
 * local day of `completedAt`, in `tz`, else the stored zone, else UTC.
 * The clock is pinned (TaskDayService.now, TaskStreakService.now); every
 * expected number is written by hand from the dataset below.
 *
 * NOW = 2030-12-10T12:00Z: Manila (UTC+8) 20:00 Dec 10, New York (UTC-5,
 * no DST in December) 07:00 Dec 10, UTC 12:00 Dec 10.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember, createProject } from './chat-fixtures';
import { TaskDayService } from '../src/task/task-day.service';
import { TaskStreakService } from '../src/task/task-streak.service';
import { API_CONTRACT } from '../src/common/api-contract';
import { TZ_INVALID } from '../src/common/local-time';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

const NOW = new Date('2030-12-10T12:00:00.000Z');
const TOMORROW = new Date('2030-12-11T12:00:00.000Z');
const D = API_CONTRACT.dashboard.fields;
const sorted = (o: object) => Object.keys(o).sort();

describe('R6a dashboard local days (integration)', () => {
  let app: INestApplication;
  let P: TestUser; // stored zone Asia/Manila
  let N: TestUser; // stored zone America/New_York
  let O: TestUser; // owns a shared project (stored zone null = UTC)
  let M: TestUser; // member of O's project, assignee
  let clock: Date;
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
    } = {},
  ) =>
    q(
      `INSERT INTO task_instance_entity (task_id, user_id, project_id, title, priority, status, due_date, "createdAt", "updatedAt", "completedAt", assignee_id)
       VALUES ($1, $2, $3, $1, 'Low', $4, $5, '2020-01-01', '2020-01-01', $6, $7)`,
      [
        id,
        user,
        opts.project ?? null,
        opts.completedAt ? 'Complete' : 'Pending',
        opts.due ?? null,
        opts.completedAt ?? null,
        opts.assignee ?? null,
      ],
    );

  const get = (u: TestUser, path: string, query: Record<string, string> = {}) =>
    request(server()).get(`/api/tasks/${path}`).query(query).set(bearer(u));

  beforeAll(async () => {
    app = await createTestApp();
    clock = NOW;
    jest.spyOn(app.get(TaskDayService), 'now').mockImplementation(() => clock);
    jest
      .spyOn(app.get(TaskStreakService), 'now')
      .mockImplementation(() => clock);

    P = await signupAndLogin(app, 'r6p');
    N = await signupAndLogin(app, 'r6n');
    O = await signupAndLogin(app, 'r6o');
    M = await signupAndLogin(app, 'r6m');
    await q(`UPDATE users SET "timeZone" = 'Asia/Manila' WHERE user_id = $1`, [
      P.user_id,
    ]);
    await q(
      `UPDATE users SET "timeZone" = 'America/New_York' WHERE user_id = $1`,
      [N.user_id],
    );

    const U = P.user_id;
    // Manila 23:30 Dec 9 (UTC Dec 9).
    await task('pA', U, { completedAt: '2030-12-09T15:30:00Z' });
    // Manila 07:30 Dec 10 (UTC Dec 9 23:30).
    await task('pB', U, { completedAt: '2030-12-09T23:30:00Z' });
    // Manila 11:00 Dec 8.
    await task('pC', U, { completedAt: '2030-12-08T03:00:00Z' });
    // Pending, due Manila 15:59 Dec 10.
    await task('pD', U, { due: '2030-12-10 07:59:00' });
    // Due today and done today (Manila 18:00): planned once.
    await task('pE', U, {
      due: '2030-12-10 09:00:00',
      completedAt: '2030-12-10T10:00:00Z',
    });
    // Due last week, done today (Manila 10:00).
    await task('pF', U, {
      due: '2030-12-03 09:00:00',
      completedAt: '2030-12-10T02:00:00Z',
    });
    // An older, longer run: Nov 1-4 (Manila noon).
    for (const d of ['01', '02', '03', '04'])
      await task(`pN${d}`, U, { completedAt: `2030-11-${d}T04:00:00Z` });
    // P's streak award today (Manila 13:00 Dec 10).
    await q(
      `INSERT INTO user_awards (user_id, award_key, created_at) VALUES ($1, 'streak:eq:3:2030-12-08', '2030-12-10T05:00:00Z')`,
      [U],
    );

    const prjN = await createProject(app, N, 'NY');
    // New York 23:30 Dec 9 (UTC Dec 10 04:30).
    await task('nA', N.user_id, { completedAt: '2030-12-10T04:30:00Z' });
    // New York 23:30 Nov 30 (UTC Dec 1 04:30), in a project.
    await task('nB', N.user_id, {
      completedAt: '2030-12-01T04:30:00Z',
      project: prjN,
    });
    // A non-streak award today is not a streak milestone.
    await q(
      `INSERT INTO user_awards (user_id, award_key, created_at) VALUES ($1, 'achievement:eq:1', '2030-12-10T11:00:00Z')`,
      [N.user_id],
    );

    // Scope: created by O, assigned to M, done today (UTC 09:00).
    const prjO = await createProject(app, O, 'Shared');
    expect((await addMember(app, O, prjO, M.username)).status).toBe(201);
    await task('sh1', O.user_id, {
      project: prjO,
      assignee: M.user_id,
      completedAt: '2030-12-10T09:00:00Z',
    });
  }, 60000);

  afterEach(() => {
    clock = NOW;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('a task completed at 23:30 local counts on that local day', () => {
    it('streak (stored zone; tz overrides)', async () => {
      const p = await get(P, `streak/${P.user_id}`);
      expect(p.status).toBe(200);
      expect(p.body.data).toEqual({
        count: 3, // Dec 8, 9, 10 Manila
        longest: 4, // Nov 1-4
        isLongest: false,
        newMilestoneToday: true,
        nextMilestone: 7,
      });
      expect(sorted(p.body.data)).toEqual([...D.streak].sort());

      // New York: Dec 9 (nA) and Nov 30 (nB); today (Dec 10) not done yet.
      const n = await get(N, `streak/${N.user_id}`);
      expect(n.body.data).toEqual({
        count: 1,
        longest: 1,
        isLongest: true,
        newMilestoneToday: false,
        nextMilestone: 3,
      });
      // In UTC nA is on Dec 10, today.
      const nUtc = await get(N, `streak/${N.user_id}`, { tz: 'UTC' });
      expect(nUtc.body.data).toMatchObject({ count: 1, longest: 1 });
      const nHonolulu = await get(N, `streak/${N.user_id}`, {
        tz: 'Pacific/Honolulu',
      });
      // Honolulu (UTC-10): nA = Dec 9 18:30, nB = Nov 30 18:30; today Dec 10 02:00.
      expect(nHonolulu.body.data).toMatchObject({ count: 1 });
    });

    it('today: done, planned once, newest first', async () => {
      const p = await get(P, `today/${P.user_id}`);
      expect(p.status).toBe(200);
      expect(p.body).toEqual({
        status: 'success',
        data: {
          date: '2030-12-10',
          doneToday: [
            {
              task_id: 'pE',
              title: 'pE',
              completedAt: '2030-12-10T10:00:00.000Z',
            },
            {
              task_id: 'pF',
              title: 'pF',
              completedAt: '2030-12-10T02:00:00.000Z',
            },
            {
              task_id: 'pB',
              title: 'pB',
              completedAt: '2030-12-09T23:30:00.000Z',
            },
          ],
          doneCount: 3,
          // pD (due), pE (due and done: once), pF (done, due last week), pB.
          plannedCount: 4,
          // RD-5a: due today (Manila 15:59) and still open.
          leftToday: [
            {
              task_id: 'pD',
              title: 'pD',
              due_date: '2030-12-10T07:59:00.000Z',
              recurring: false,
            },
          ],
        },
      });
      expect(sorted(p.body.data)).toEqual([...D.today].sort());
      expect(sorted(p.body.data.doneToday[0])).toEqual([...D.todayTask].sort());

      // tz=UTC: today is Dec 10 UTC, so pB (Dec 9 23:30 UTC) is yesterday.
      const utc = await get(P, `today/${P.user_id}`, { tz: 'UTC' });
      expect(utc.body.data.doneToday.map((t: any) => t.task_id)).toEqual([
        'pE',
        'pF',
      ]);
      expect(utc.body.data.plannedCount).toBe(3);

      // New York: nA is yesterday (Dec 9 23:30).
      const n = await get(N, `today/${N.user_id}`);
      expect(n.body.data).toEqual({
        date: '2030-12-10',
        doneToday: [],
        doneCount: 0,
        plannedCount: 0,
        leftToday: [],
      });
    });

    it('month: per local day, totals, best day', async () => {
      const dec = await get(P, `month/${P.user_id}`, { month: '2030-12' });
      expect(dec.status).toBe(200);
      expect(dec.body).toEqual({
        status: 'success',
        data: {
          month: '2030-12',
          days: [
            { date: '2030-12-08', count: 1 },
            { date: '2030-12-09', count: 1 },
            { date: '2030-12-10', count: 3 },
          ],
          total: 5,
          activeDays: 3,
          bestDay: { date: '2030-12-10', count: 3 },
        },
      });
      expect(sorted(dec.body.data)).toEqual([...D.month].sort());
      // Tie: the earliest date.
      const nov = await get(P, `month/${P.user_id}`, { month: '2030-11' });
      expect(nov.body.data).toMatchObject({
        total: 4,
        activeDays: 4,
        bestDay: { date: '2030-11-01', count: 1 },
      });
      // Empty month.
      const oct = await get(P, `month/${P.user_id}`, { month: '2030-10' });
      expect(oct.body.data).toEqual({
        month: '2030-10',
        days: [],
        total: 0,
        activeDays: 0,
        bestDay: null,
      });

      // New York: nB is Nov 30, nA Dec 9.
      const nNov = await get(N, `month/${N.user_id}`, { month: '2030-11' });
      expect(nNov.body.data.days).toEqual([{ date: '2030-11-30', count: 1 }]);
      const nDec = await get(N, `month/${N.user_id}`, { month: '2030-12' });
      expect(nDec.body.data.days).toEqual([{ date: '2030-12-09', count: 1 }]);
      // The same rows in UTC: both in December.
      const nUtc = await get(N, `month/${N.user_id}`, {
        month: '2030-12',
        tz: 'UTC',
      });
      expect(nUtc.body.data.days).toEqual([
        { date: '2030-12-01', count: 1 },
        { date: '2030-12-10', count: 1 },
      ]);
    });

    it('completion trend and calendar heat map', async () => {
      const t = await get(P, `completion-trend/${P.user_id}`, {
        startDate: '2030-12-08',
        endDate: '2030-12-10',
      });
      expect(t.body.data).toEqual([
        { date: '2030-12-08', day: 'Sun', completed: 1 },
        { date: '2030-12-09', day: 'Mon', completed: 1 },
        { date: '2030-12-10', day: 'Tue', completed: 3 },
      ]);
      // An instant is the local date it falls on (16:00Z Dec 7 = Manila Dec 8).
      const ti = await get(P, `completion-trend/${P.user_id}`, {
        startDate: '2030-12-07T16:00:00.000Z',
        endDate: '2030-12-08T15:59:59.999Z',
      });
      expect(ti.body.data).toEqual([
        { date: '2030-12-08', day: 'Sun', completed: 1 },
      ]);
      const nt = await get(N, `completion-trend/${N.user_id}`, {
        startDate: '2030-12-09',
        endDate: '2030-12-10',
      });
      expect(nt.body.data.map((x: any) => x.completed)).toEqual([1, 0]);

      const h = await get(P, `calendar-heatmap/${P.user_id}`, {
        month: '12',
        year: '2030',
      });
      expect(h.body.data).toHaveLength(31);
      expect(h.body.data.filter((c: any) => c.value > 0)).toEqual([
        { date: '2030-12-08', value: 1 },
        { date: '2030-12-09', value: 1 },
        { date: '2030-12-10', value: 3 },
      ]);
      const nh = await get(N, `calendar-heatmap/${N.user_id}`, {
        month: '11',
        year: '2030',
      });
      expect(nh.body.data).toHaveLength(30);
      expect(nh.body.data.filter((c: any) => c.value > 0)).toEqual([
        { date: '2030-11-30', value: 1 },
      ]);
    });

    it('task distribution: the local month by completedAt', async () => {
      const nov = await get(N, `task-distribution/${N.user_id}`, {
        month: '11',
        year: '2030',
      });
      expect(nov.body.data).toEqual([
        { title: 'NY', value: 1, fill: '#3366ff' },
      ]);
      const dec = await get(N, `task-distribution/${N.user_id}`, {
        month: '12',
        year: '2030',
      });
      expect(dec.body.data).toEqual([
        { title: 'NY', value: 0, fill: '#3366ff' },
      ]);
      const decUtc = await get(N, `task-distribution/${N.user_id}`, {
        month: '12',
        year: '2030',
        tz: 'UTC',
      });
      expect(decUtc.body.data[0].value).toBe(1);
    });

    it('task distribution months: only local months with a count', async () => {
      // nB is New York Nov 30 (UTC Dec 1) in project NY; nA has no project.
      const ny = await get(N, `task-distribution/${N.user_id}/months`, {
        year: '2030',
      });
      expect(ny.status).toBe(200);
      expect(ny.body.data).toEqual([11]);
      const utc = await get(N, `task-distribution/${N.user_id}/months`, {
        year: '2030',
        tz: 'UTC',
      });
      expect(utc.body.data).toEqual([12]);
      // P's tasks have no project, so nothing to distribute.
      const p = await get(P, `task-distribution/${P.user_id}/months`, {
        year: '2030',
      });
      expect(p.body.data).toEqual([]);
      // The responsible person: M (assignee) gets O's shared task, O doesn't.
      const m = await get(M, `task-distribution/${M.user_id}/months`, {
        year: '2030',
      });
      expect(m.body.data).toEqual([12]);
      const o = await get(O, `task-distribution/${O.user_id}/months`, {
        year: '2030',
      });
      expect(o.body.data).toEqual([]);
      const other = await get(N, `task-distribution/${N.user_id}/months`, {
        year: '2031',
      });
      expect(other.body.data).toEqual([]);
    });
  });

  it('an edit to a completed task the next day does not move its day', async () => {
    const before = await q(
      `SELECT "completedAt", "updatedAt" FROM task_instance_entity WHERE task_id = 'pC'`,
    );
    const res = await request(server())
      .patch('/api/tasks/pC')
      .set(bearer(P))
      .send({ title: 'pC renamed' });
    expect(res.body.status).toBe('success');
    const after = await q(
      `SELECT "completedAt", "updatedAt" FROM task_instance_entity WHERE task_id = 'pC'`,
    );
    expect(after[0].completedAt).toEqual(before[0].completedAt);
    expect(after[0].updatedAt.getTime()).toBeGreaterThan(
      before[0].updatedAt.getTime(),
    );
    const dec = await get(P, `month/${P.user_id}`, { month: '2030-12' });
    expect(dec.body.data.days[0]).toEqual({ date: '2030-12-08', count: 1 });
    expect((await get(P, `streak/${P.user_id}`)).body.data.count).toBe(3);
  });

  it('un-completing removes a task from today and the month', async () => {
    const res = await request(server())
      .patch('/api/tasks/update-task-status/pF/status/Pending')
      .set(bearer(P));
    expect(res.body.status).toBe('success');
    try {
      const today = await get(P, `today/${P.user_id}`);
      expect(today.body.data.doneToday.map((t: any) => t.task_id)).toEqual([
        'pE',
        'pB',
      ]);
      // pF is no longer done today and was due last week: not planned.
      expect(today.body.data).toMatchObject({ doneCount: 2, plannedCount: 3 });
      const dec = await get(P, `month/${P.user_id}`, { month: '2030-12' });
      expect(dec.body.data).toMatchObject({
        total: 4,
        bestDay: { date: '2030-12-10', count: 2 },
      });
    } finally {
      await q(
        `UPDATE task_instance_entity SET status = 'Complete', "completedAt" = '2030-12-10T02:00:00Z' WHERE task_id = 'pF'`,
      );
    }
  });

  it('newMilestoneToday: true right after a streak award today, false tomorrow', async () => {
    expect(
      (await get(P, `streak/${P.user_id}`)).body.data.newMilestoneToday,
    ).toBe(true);
    clock = TOMORROW;
    const s = (await get(P, `streak/${P.user_id}`)).body.data;
    // Tomorrow (Dec 11) nothing is done yet: the run ending Dec 10 still counts.
    expect(s).toEqual({
      count: 3,
      longest: 4,
      isLongest: false,
      newMilestoneToday: false,
      nextMilestone: 7,
    });
  });

  it('scope: a shared-project task assigned to me counts for me, not the creator', async () => {
    const m = await get(M, `today/${M.user_id}`);
    expect(m.body.data).toMatchObject({ doneCount: 1, plannedCount: 1 });
    const o = await get(O, `today/${O.user_id}`);
    expect(o.body.data).toMatchObject({ doneCount: 0, plannedCount: 0 });
    expect(
      (await get(M, `month/${M.user_id}`, { month: '2030-12' })).body.data
        .total,
    ).toBe(1);
    expect(
      (await get(O, `month/${O.user_id}`, { month: '2030-12' })).body.data
        .total,
    ).toBe(0);
    expect((await get(M, `streak/${M.user_id}`)).body.data.count).toBe(1);
    expect((await get(O, `streak/${O.user_id}`)).body.data.count).toBe(0);
    const mt = await get(M, `completion-trend/${M.user_id}`, {
      startDate: '2030-12-10',
      endDate: '2030-12-10',
    });
    expect(mt.body.data[0].completed).toBe(1);
  });

  describe('validation and access', () => {
    const routes = (u: TestUser) => [
      `streak/${u.user_id}`,
      `today/${u.user_id}`,
      `month/${u.user_id}?month=2030-12`,
      `completion-trend/${u.user_id}?startDate=2030-12-01&endDate=2030-12-02`,
      `task-distribution/${u.user_id}?month=12&year=2030`,
      `calendar-heatmap/${u.user_id}?month=12&year=2030`,
    ];

    it('tz=Mars/Olympus is 400 on every analytics route', async () => {
      for (const path of routes(P)) {
        const sep = path.includes('?') ? '&' : '?';
        const res = await request(server())
          .get(`/api/tasks/${path}${sep}tz=Mars/Olympus`)
          .set(bearer(P));
        expect([path, res.status, res.body.message]).toEqual([
          path,
          400,
          TZ_INVALID,
        ]);
      }
    });

    it("another user's id is 401; no token is 401", async () => {
      for (const path of routes(N)) {
        const res = await request(server())
          .get(`/api/tasks/${path}`)
          .set(bearer(P));
        expect([path, res.status]).toEqual([path, 401]);
      }
      for (const path of ['today', 'month']) {
        const res = await request(server()).get(
          `/api/tasks/${path}/${P.user_id}`,
        );
        expect(res.status).toBe(401);
      }
    });

    it('month: required, YYYY-MM, not in the future (local)', async () => {
      for (const month of [undefined, '2030-13', '2030-1', 'december']) {
        const res = await get(
          P,
          `month/${P.user_id}`,
          month === undefined ? {} : { month },
        );
        expect([month, res.status, res.body.message]).toEqual([
          month,
          400,
          'month must be YYYY-MM.',
        ]);
      }
      const future = await get(P, `month/${P.user_id}`, { month: '2031-01' });
      expect(future.status).toBe(400);
      expect(future.body.message).toBe("month can't be in the future.");
      // Dec 31 23:30 New York = Jan 1 in Manila: January is not future for P.
      clock = new Date('2031-01-01T04:30:00Z');
      expect(
        (await get(P, `month/${P.user_id}`, { month: '2031-01' })).status,
      ).toBe(200);
      expect(
        (await get(N, `month/${N.user_id}`, { month: '2031-01' })).status,
      ).toBe(400);
    });

    it('task-distribution and heat map reject a bad month or year', async () => {
      for (const query of [
        { month: '13', year: '2030' },
        { month: 'x', year: '2030' },
        { month: '12', year: '30' },
      ]) {
        const res = await get(P, `calendar-heatmap/${P.user_id}`, query);
        expect(res.status).toBe(400);
      }
      for (const year of ['', '30', 'x2030']) {
        const res = await get(P, `task-distribution/${P.user_id}/months`, {
          year,
        });
        expect(res.status).toBe(400);
      }
      const stranger = await get(P, `task-distribution/${N.user_id}/months`, {
        year: '2030',
      });
      expect(stranger.status).toBe(401);
    });
  });
});
