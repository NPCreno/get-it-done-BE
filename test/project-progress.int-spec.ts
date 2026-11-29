/**
 * R3a / RB-1: project status, task completedAt, focus sessions, the projects
 * overview and the project summary, over real HTTP and the real database.
 * Every expected number is written by hand from the dataset below; week and
 * month bounds come from localPeriods (unit tested in local-time.spec.ts).
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { Client } from '@modelcontextprotocol/client';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { addMember } from './chat-fixtures';
import { call, connectMcp, createPat, listen } from './mcp-helpers';
import { localPeriods } from '../src/common/local-time';
import { ProjectOverviewService } from '../src/projects/project-overview.service';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);

const SEC = 1000;
const MIN = 60 * SEC;
const sorted = (o: object) => Object.keys(o).sort();
const P = API_CONTRACT.projects.fields;

describe('R3a project progress and focus (integration)', () => {
  let app: INestApplication;
  let base: string;
  let O: TestUser; // owns the overview dataset
  let E: TestUser; // member of O's PA-NEW
  let F: TestUser; // stranger
  let calls: string[] = [];
  let spy: jest.SpyInstance;
  const server = () => app.getHttpServer();

  const proj = (
    id: string,
    user: string,
    created: string,
    opts: { status?: string; finishedAt?: Date | null; deleted?: string } = {},
  ) =>
    q(
      `INSERT INTO project_entity (project_id, user_id, title, color, "colorLabel", "createdAt", "updatedAt", status, "finishedAt", "deletedAt")
       VALUES ($1, $2, $1, '#336699', 'Blue', $3, $3, $4, $5, $6)`,
      [
        id,
        user,
        created,
        opts.status ?? 'active',
        opts.finishedAt ?? null,
        opts.deleted ?? null,
      ],
    );

  const task = (
    id: string,
    user: string,
    project: string | null,
    status: string,
    opts: {
      due?: string | null;
      created?: string;
      completedAt?: Date | null;
      assignee?: string;
      deleted?: string;
    } = {},
  ) =>
    q(
      `INSERT INTO task_instance_entity (task_id, user_id, project_id, title, priority, status, due_date, "createdAt", "updatedAt", "completedAt", assignee_id, "deletedAt")
       VALUES ($1, $2, $3, $1, 'Low', $4, $5, $6, $6, $7, $8, $9)`,
      [
        id,
        user,
        project,
        status,
        opts.due ?? null,
        opts.created ?? '2026-01-01',
        opts.completedAt ?? null,
        opts.assignee ?? null,
        opts.deleted ?? null,
      ],
    );

  const session = (
    user: string,
    project: string | null,
    taskId: string | null,
    ended: Date,
    minutes: number,
  ) =>
    q(
      `INSERT INTO focus_session_entity (user_id, client_id, task_id, project_id, started_at, ended_at, minutes)
       VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6)`,
      [
        user,
        taskId,
        project,
        new Date(ended.getTime() - minutes * MIN),
        ended,
        minutes,
      ],
    );

  const completedAtOf = async (taskId: string) =>
    (
      await q<{ completedAt: Date | null }>(
        `SELECT "completedAt" FROM task_instance_entity WHERE task_id = $1`,
        [taskId],
      )
    )[0].completedAt;

  const overview = (u: TestUser, tz?: string) =>
    request(server())
      .get('/api/projects/overview')
      .query(tz === undefined ? {} : { tz })
      .set(bearer(u));

  const summary = (u: TestUser, pid: string, tz?: string) =>
    request(server())
      .get(`/api/projects/${pid}/summary`)
      .query(tz === undefined ? {} : { tz })
      .set(bearer(u));

  const counted = async <T>(fn: () => Promise<T>) => {
    calls = [];
    const out = await fn();
    return { out, calls: [...calls] };
  };

  // The current week and month for the dataset (fixed when the suite starts).
  const now = new Date();
  const manila = localPeriods(now, 'Asia/Manila');
  const inWeek = new Date(manila.weekStart.getTime() + SEC);
  const beforeWeek = new Date(manila.weekStart.getTime() - SEC);
  const thisMonth = new Date(
    Math.min(manila.monthStart.getTime() + MIN, now.getTime() - SEC),
  );
  const lastMonth = new Date(manila.monthStart.getTime() - 24 * 60 * MIN);
  /** How many instants fall in tz's current week. */
  const inWeekOf = (tz: string, instants: Date[]) => {
    const p = localPeriods(now, tz);
    return instants.filter((d) => d >= p.weekStart && d < p.weekEnd).length;
  };

  beforeAll(async () => {
    app = await createTestApp();
    base = await listen(app);
    O = await signupAndLogin(app, 'owner');
    E = await signupAndLogin(app, 'member');
    F = await signupAndLogin(app, 'stranger');

    // O's projects. Expected order: PA-NEW, PA-OLD, PF-A, PF-B, PR.
    await proj('PA-OLD', O.user_id, '2026-01-01');
    await proj('PA-NEW', O.user_id, '2026-02-01');
    await proj('PF-A', O.user_id, '2026-01-05', {
      status: 'finished',
      finishedAt: thisMonth,
    });
    await proj('PF-B', O.user_id, '2026-01-06', {
      status: 'finished',
      finishedAt: lastMonth,
    });
    await proj('PR', O.user_id, '2026-03-01', { status: 'archived' });
    await proj('PX', O.user_id, '2026-04-01', { deleted: '2026-04-02' });
    await proj('PF-PRIV', F.user_id, '2026-01-01');
    expect((await addMember(app, O, 'PA-NEW', E.username)).status).toBe(201);

    // PA-NEW: n3 is next (earliest due); n4 done; n5 deleted.
    await task('n1', O.user_id, 'PA-NEW', 'Pending', { created: '2026-01-01' });
    await task('n2', O.user_id, 'PA-NEW', 'Pending', {
      due: '2026-12-10',
      created: '2026-03-01',
    });
    await task('n3', O.user_id, 'PA-NEW', 'Pending', {
      due: '2026-12-05',
      created: '2026-03-02',
    });
    await task('n4', O.user_id, 'PA-NEW', 'Complete', {
      due: '2026-12-01',
      completedAt: inWeek,
    });
    await task('n5', O.user_id, 'PA-NEW', 'Pending', {
      due: '2026-11-01',
      deleted: '2026-11-02',
    });
    // Assigned to E and done this week: E's, not O's, in the week count.
    await task('n6', O.user_id, 'PA-NEW', 'Complete', {
      assignee: E.user_id,
      completedAt: inWeek,
    });
    // PA-OLD: same due date, the older one wins.
    await task('o1', O.user_id, 'PA-OLD', 'Pending', {
      due: '2026-12-05',
      created: '2026-02-02',
    });
    await task('o2', O.user_id, 'PA-OLD', 'Pending', {
      due: '2026-12-05',
      created: '2026-02-01',
    });
    // PF-A: only an undated open task (nulls last, but still the next).
    await task('f1', O.user_id, 'PF-A', 'Pending');
    // No project: done just before the week, and a deleted one in the week.
    await task('w1', O.user_id, null, 'Complete', { completedAt: beforeWeek });
    await task('w2', O.user_id, null, 'Complete', {
      completedAt: inWeek,
      deleted: '2026-11-03',
    });
    // F's private task.
    await task('fp', F.user_id, 'PF-PRIV', 'Pending');

    // Focus: O 25 min in the week on n2, O 30 min before the week on n4,
    // E 50 min in the week on n3 (never in O's numbers).
    await session(
      O.user_id,
      'PA-NEW',
      'n2',
      new Date(inWeek.getTime() + 10 * MIN),
      25,
    );
    await session(O.user_id, 'PA-NEW', 'n4', beforeWeek, 30);
    await session(
      E.user_id,
      'PA-NEW',
      'n3',
      new Date(inWeek.getTime() + 20 * MIN),
      50,
    );

    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original = PostgresQueryRunner.prototype.query;
    spy = jest
      .spyOn(PostgresQueryRunner.prototype, 'query')
      .mockImplementation(function (this: PostgresQueryRunner, ...args) {
        calls.push(String(args[0]));
        return original.apply(this, args);
      });
  }, 60000);

  afterAll(async () => {
    spy?.mockRestore();
    await app?.close();
  });

  describe('completedAt follows the status', () => {
    it('C1 create, status route and PATCH body set and clear it', async () => {
      const create = (status: string) =>
        request(server())
          .post('/api/tasks/create')
          .set(bearer(O))
          .send({
            title: `Made ${status}`,
            priority: 'Low',
            status,
            isRecurring: false,
          });
      const done = await create('Complete');
      const open = await create('Pending');
      expect(await completedAtOf(done.body.data.task_id)).toBeInstanceOf(Date);
      expect(await completedAtOf(open.body.data.task_id)).toBeNull();

      const id = open.body.data.task_id as string;
      const setStatus = (s: string) =>
        request(server())
          .patch(`/api/tasks/update-task-status/${id}/status/${s}`)
          .set(bearer(O));
      await setStatus('Complete');
      const first = await completedAtOf(id);
      expect(first).toBeInstanceOf(Date);
      expect(Math.abs(first!.getTime() - Date.now())).toBeLessThan(60 * SEC);
      await setStatus('Pending');
      expect(await completedAtOf(id)).toBeNull();
      await setStatus('Overdue');
      expect(await completedAtOf(id)).toBeNull();

      const patch = (body: object) =>
        request(server()).patch(`/api/tasks/${id}`).set(bearer(O)).send(body);
      expect((await patch({ status: 'Complete' })).body.status).toBe('success');
      const viaBody = await completedAtOf(id);
      expect(viaBody).toBeInstanceOf(Date);
      // Already Complete: a repeat or another field keeps the time.
      await q(
        `UPDATE task_instance_entity SET "completedAt" = '2026-11-20T10:40:00Z' WHERE task_id = $1`,
        [id],
      );
      await patch({ status: 'Complete' });
      await patch({ title: 'Renamed' });
      expect((await completedAtOf(id))!.toISOString()).toBe(
        '2026-11-20T10:40:00.000Z',
      );
      const cleared = await patch({ status: 'Overdue' });
      expect(cleared.body.data.completedAt).toBeNull();
      expect(await completedAtOf(id)).toBeNull();
      // Out of the overview dataset below.
      await q(`DELETE FROM task_instance_entity WHERE task_id = ANY($1)`, [
        [id, done.body.data.task_id],
      ]);
    });

    it('C2 MCP set_task_status sets and clears it', async () => {
      const mcp: Client = await connectMcp(
        base,
        (await createPat(app, O)).token,
      );
      try {
        expect(
          (
            await call(mcp, 'set_task_status', {
              task_id: 'o1',
              status: 'Complete',
            })
          ).isError,
        ).toBe(false);
        expect(await completedAtOf('o1')).toBeInstanceOf(Date);
        expect(
          (
            await call(mcp, 'set_task_status', {
              task_id: 'o1',
              status: 'Pending',
            })
          ).isError,
        ).toBe(false);
        expect(await completedAtOf('o1')).toBeNull();
        // R3a: list_projects and get_project carry the status.
        const list = await call(mcp, 'list_projects');
        const byId = new Map(
          (list.data.projects as { project_id: string; status: string }[]).map(
            (p) => [p.project_id, p.status],
          ),
        );
        expect(byId.get('PF-A')).toBe('finished');
        expect(byId.get('PR')).toBe('archived');
        expect(byId.get('PA-NEW')).toBe('active');
        expect(
          (await call(mcp, 'get_project', { project_id: 'PF-B' })).data.project
            .status,
        ).toBe('finished');
      } finally {
        await mcp.close();
      }
    });

    it('C3 task rows carry completedAt (ISO string or null)', async () => {
      const byProj = await request(server())
        .get('/api/tasks/getTasksByProj/PA-NEW')
        .set(bearer(O));
      // No date window: the undated tasks (n1 open, n6 done).
      const rows = byProj.body as {
        task_id: string;
        completedAt: string | null;
      }[];
      const n6 = rows.find((r) => r.task_id === 'n6')!;
      expect(n6.completedAt).toBe(inWeek.toISOString());
      expect(rows.find((r) => r.task_id === 'n1')!.completedAt).toBeNull();
      const mine = await request(server())
        .get(`/api/tasks/getTasksByUser/${O.user_id}`)
        .set(bearer(O));
      expect(mine.body.status).toBe('success');
      for (const r of mine.body.data as object[])
        expect(r).toHaveProperty('completedAt');
    });
  });

  describe('project status', () => {
    const patch = (u: TestUser, pid: string, body: object) =>
      request(server()).patch(`/api/projects/${pid}`).set(bearer(u)).send(body);

    it('S1 owner: finished stamps finishedAt, leaving clears it', async () => {
      await proj('PS', O.user_id, '2026-05-01');
      const fin = await patch(O, 'PS', { status: 'finished' });
      expect(fin.status).toBe(200);
      expect(fin.body.data.status).toBe('finished');
      expect(fin.body.data.finishedAt).toEqual(expect.any(String));
      const stamped = fin.body.data.finishedAt as string;
      // Same status again: the time stays.
      expect(
        (await patch(O, 'PS', { status: 'finished' })).body.data.finishedAt,
      ).toBe(stamped);
      const arch = await patch(O, 'PS', { status: 'archived', title: 'Kept' });
      expect(arch.body.data).toMatchObject({
        status: 'archived',
        finishedAt: null,
        title: 'Kept',
      });
      expect(
        (await patch(O, 'PS', { status: 'active' })).body.data.status,
      ).toBe('active');
      await q(`DELETE FROM project_entity WHERE project_id = 'PS'`);
    });

    it('S2 a member gets 403 OWNER_ONLY, a stranger the old 401', async () => {
      const member = await patch(E, 'PA-NEW', { status: 'archived' });
      expect(member.status).toBe(403);
      expect(member.body.message).toBe('Only the project owner can do this.');
      expect((await patch(F, 'PA-NEW', { status: 'archived' })).status).toBe(
        401,
      );
      const [row] = await q(
        `SELECT status FROM project_entity WHERE project_id = 'PA-NEW'`,
      );
      expect(row.status).toBe('active');
    });

    it('S3 a bad or null status is 400; create ignores status', async () => {
      expect((await patch(O, 'PA-NEW', { status: 'paused' })).status).toBe(400);
      expect((await patch(O, 'PA-NEW', { status: null })).status).toBe(400);
      const created = await request(server())
        .post('/api/projects/create')
        .set(bearer(O))
        .send({
          title: 'Fresh',
          color: '#336699',
          colorLabel: 'Blue',
          status: 'archived',
        });
      expect(created.body.data.status).toBe('active');
      expect(created.body.data.finishedAt).toBeNull();
      await q(`DELETE FROM project_entity WHERE project_id = $1`, [
        created.body.data.project_id,
      ]);
    });
  });

  describe('overview', () => {
    it('O1 own rows: order, counts, total/done, nextTask, own focus only', async () => {
      const res = await overview(O, 'Asia/Manila');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
      const data = res.body.data;
      expect(sorted(data)).toEqual([...P.overview].sort());
      expect(
        data.projects.map((p: { project_id: string }) => p.project_id),
      ).toEqual(['PA-NEW', 'PA-OLD', 'PF-A', 'PF-B', 'PR']);
      for (const p of data.projects)
        expect(sorted(p)).toEqual([...P.overviewRow].sort());
      const [paNew, paOld, pfA, pfB, pr] = data.projects;
      expect(paNew).toMatchObject({
        title: 'PA-NEW',
        status: 'active',
        finishedAt: null,
        total: 5, // n1-n4, n6 (n5 deleted)
        done: 2, // n4, n6
        nextTask: {
          task_id: 'n3',
          title: 'n3',
          due_date: '2026-12-05T00:00:00.000Z',
        },
        focusMinutes: 55, // O's 25 + 30; E's 50 is not O's
      });
      expect(sorted(paNew.nextTask)).toEqual([...P.nextTask].sort());
      expect(paOld.nextTask.task_id).toBe('o2'); // tie on due date: older
      expect(pfA.nextTask).toEqual({
        task_id: 'f1',
        title: 'f1',
        due_date: null,
      });
      expect(pfA.finishedAt).toBe(thisMonth.toISOString());
      expect(pfB.status).toBe('finished');
      expect(pr).toMatchObject({
        status: 'archived',
        total: 0,
        done: 0,
        nextTask: null,
        focusMinutes: 0,
      });
      expect(data.counts).toEqual({
        active: 2,
        finished: 2,
        archived: 1,
        finishedThisMonth: 1,
      });
      expect(data.shared).toEqual([]);
    });

    it('O2 the week follows tz: tasks done (my tasks) and my focus minutes', async () => {
      // O's own done tasks: n4 (in Manila's week) and w1 (just before it);
      // n6 is E's, w2 is deleted. O's sessions end at inWeek+10m and beforeWeek.
      const done = [inWeek, beforeWeek];
      const focusEnds: [Date, number][] = [
        [new Date(inWeek.getTime() + 10 * MIN), 25],
        [beforeWeek, 30],
      ];
      for (const tz of ['Asia/Manila', 'America/Bogota', 'UTC']) {
        const res = await overview(O, tz);
        const p = localPeriods(new Date(), tz);
        const focus = focusEnds
          .filter(([d]) => d >= p.weekStart && d < p.weekEnd)
          .reduce((s, [, m]) => s + m, 0);
        expect([tz, res.body.data.week]).toEqual([
          tz,
          { tasksDone: inWeekOf(tz, done), focusMinutes: focus },
        ]);
      }
      // Manila by construction: n4 in, w1 out; 25 in, 30 out.
      expect((await overview(O, 'Asia/Manila')).body.data.week).toEqual({
        tasksDone: 1,
        focusMinutes: 25,
      });
    });

    it('O3 the default tz is UTC; a bad tz is 400', async () => {
      const def = await overview(O);
      const utc = await overview(O, 'UTC');
      expect(def.status).toBe(200);
      expect(def.body.data.week).toEqual(utc.body.data.week);
      const bad = await overview(O, 'Mars/Olympus');
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe(
        'tz must be an IANA time zone name, like Asia/Manila.',
      );
      expect(
        (await request(server()).get('/api/projects/overview')).status,
      ).toBe(401);
    });

    it('O4 shared rows for a member (own focus only), none for a stranger', async () => {
      const member = (await overview(E)).body.data;
      expect(member.projects).toEqual([]);
      expect(member.counts).toEqual({
        active: 0,
        finished: 0,
        archived: 0,
        finishedThisMonth: 0,
      });
      expect(member.shared).toHaveLength(1);
      expect(sorted(member.shared[0])).toEqual(
        [...P.overviewRow, ...P.sharedRowExtra].sort(),
      );
      expect(member.shared[0]).toMatchObject({
        project_id: 'PA-NEW',
        owner_username: O.username,
        total: 5,
        done: 2,
        focusMinutes: 50, // E's own; O's 55 never shows
      });
      const stranger = (await overview(F)).body.data;
      expect(stranger.shared).toEqual([]);
      expect(
        stranger.projects.map((p: { project_id: string }) => p.project_id),
      ).toEqual(['PF-PRIV']);
      // A member's done tasks and focus are not in the owner's week either.
      expect(
        (await overview(E, 'Asia/Manila')).body.data.week.focusMinutes,
      ).toBe(
        inWeekOf('Asia/Manila', [new Date(inWeek.getTime() + 20 * MIN)]) * 50,
      );
    });

    it('O5 a fixed number of queries: 2 with 1 project and with 20', async () => {
      const svc = app.get(ProjectOverviewService);
      const Q = await signupAndLogin(app, 'counter');
      await proj('QC-0', Q.user_id, '2026-01-01');
      await task('qc0', Q.user_id, 'QC-0', 'Pending');
      const one = await counted(() => svc.overview(Q.user_id, 'UTC'));
      expect(one.out.projects).toHaveLength(1);
      for (let i = 1; i < 20; i++) {
        await proj(
          `QC-${i}`,
          Q.user_id,
          `2026-01-${String(i + 1).padStart(2, '0')}`,
        );
        await task(
          `qc${i}`,
          Q.user_id,
          `QC-${i}`,
          i % 2 ? 'Complete' : 'Pending',
          {
            completedAt: i % 2 ? new Date() : null,
          },
        );
        await session(Q.user_id, `QC-${i}`, `qc${i}`, new Date(), 5);
      }
      const twenty = await counted(() => svc.overview(Q.user_id, 'UTC'));
      expect(twenty.out.projects).toHaveLength(20);
      expect(one.calls).toHaveLength(2);
      expect(twenty.calls).toHaveLength(2);
      const sum = await counted(() => svc.summary('QC-5', Q.user_id));
      expect(sum.calls).toHaveLength(2);
    });
  });

  describe('summary', () => {
    it('M1 owner: row fields plus role, open, sessions, lastWorkedAt, taskSessions', async () => {
      const res = await summary(O, 'PA-NEW', 'Asia/Manila');
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(sorted(d)).toEqual([...P.overviewRow, ...P.summaryExtra].sort());
      expect(d).toMatchObject({
        project_id: 'PA-NEW',
        role: 'owner',
        owner_username: O.username,
        total: 5,
        done: 2,
        open: 3,
        focusMinutes: 55,
        sessions: 2,
        nextTask: { task_id: 'n3' },
        // n2 is open (O's session counts); n4 is Complete (left out)
        taskSessions: { n2: 1 },
      });
      // max(O's latest session end inWeek+10m, latest task completion inWeek)
      expect(d.lastWorkedAt).toBe(
        new Date(inWeek.getTime() + 10 * MIN).toISOString(),
      );
    });

    it('M2 member: role member, own sessions only', async () => {
      const d = (await summary(E, 'PA-NEW')).body.data;
      expect(d).toMatchObject({
        role: 'member',
        owner_username: O.username,
        sessions: 1,
        focusMinutes: 50,
        taskSessions: { n3: 1 },
      });
      // E's session ended inWeek+20m, the latest of all
      expect(d.lastWorkedAt).toBe(
        new Date(inWeek.getTime() + 20 * MIN).toISOString(),
      );
    });

    it('M3 a stranger, a missing and a deleted project are the same 404', async () => {
      for (const [u, pid] of [
        [F, 'PA-NEW'],
        [O, 'NOPE'],
        [O, 'PX'],
      ] as const) {
        const res = await summary(u, pid);
        expect([pid, res.status, res.body.message]).toEqual([
          pid,
          404,
          'Project not found',
        ]);
      }
      expect((await summary(O, 'PA-NEW', 'nope')).status).toBe(400);
    });

    it('M4 no activity: lastWorkedAt null, taskSessions empty', async () => {
      const d = (await summary(O, 'PR')).body.data;
      expect(d).toMatchObject({
        open: 0,
        sessions: 0,
        lastWorkedAt: null,
        taskSessions: {},
      });
    });
  });

  describe('focus sessions', () => {
    const post = (u: TestUser | null, body: object) => {
      const r = request(server()).post('/api/focus-sessions').send(body);
      return u ? r.set(bearer(u)) : r;
    };
    const body = (clientId: string, extra: object = {}) => ({
      clientId,
      startedAt: new Date(Date.now() - 30 * MIN).toISOString(),
      endedAt: new Date(Date.now() - 5 * MIN).toISOString(),
      minutes: 25,
      ...extra,
    });
    const C1 = '0b7d4f0a-1111-4c8e-9f00-0a1b2c3d4e5f';

    it('F1 stores once per clientId; projectId comes from the task', async () => {
      const first = await post(
        O,
        body(C1, { taskId: 'n1', projectId: 'PF-PRIV' }),
      );
      expect(first.status).toBe(201);
      expect(first.body.status).toBe('success');
      expect(sorted(first.body.data)).toEqual(
        [...API_CONTRACT.focus.fields.session].sort(),
      );
      expect(first.body.data).toMatchObject({
        clientId: C1,
        minutes: 25,
        taskId: 'n1',
        projectId: 'PA-NEW',
        endedAt: expect.any(String),
      });
      const again = await post(O, body(C1, { minutes: 3 }));
      expect(again.status).toBe(200);
      expect(again.body.data).toEqual(first.body.data);
      const [n] = await q(
        `SELECT count(*)::int AS n FROM focus_session_entity WHERE client_id = $1`,
        [C1],
      );
      expect(n.n).toBe(1);
    });

    it('F2 another user may reuse a clientId; no task means no project', async () => {
      const res = await post(F, body(C1));
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ taskId: null, projectId: null });
    });

    it('F3 a member logs focus on a shared task; it stays out of the owner totals', async () => {
      const before = (await summary(O, 'PA-NEW')).body.data;
      const res = await post(
        E,
        body('0b7d4f0a-2222-4c8e-9f00-0a1b2c3d4e5f', { taskId: 'n2' }),
      );
      expect(res.status).toBe(201);
      expect(res.body.data.projectId).toBe('PA-NEW');
      const after = (await summary(O, 'PA-NEW')).body.data;
      expect(after.focusMinutes).toBe(before.focusMinutes);
      expect(after.sessions).toBe(before.sessions);
      expect(after.taskSessions).toEqual(before.taskSessions);
    });

    it('F4 a task the caller cannot see is 404, like a missing one', async () => {
      for (const taskId of ['fp', 'missing-task']) {
        const res = await post(
          O,
          body('0b7d4f0a-3333-4c8e-9f00-0a1b2c3d4e5f', { taskId }),
        );
        expect([taskId, res.status, res.body.message]).toEqual([
          taskId,
          404,
          'Task not found',
        ]);
      }
      const [n] = await q(
        `SELECT count(*)::int AS n FROM focus_session_entity WHERE client_id = '0b7d4f0a-3333-4c8e-9f00-0a1b2c3d4e5f'`,
      );
      expect(n.n).toBe(0);
    });

    it('F5 no token is 401; a bad body is 400', async () => {
      expect((await post(null, body(C1))).status).toBe(401);
      expect((await post(O, body('not-a-uuid'))).status).toBe(400);
      expect((await post(O, body(C1, { minutes: 0 }))).status).toBe(400);
      expect(
        (
          await post(
            O,
            body(C1, {
              endedAt: new Date(Date.now() + 10 * MIN).toISOString(),
            }),
          )
        ).status,
      ).toBe(400);
    });
  });

  it('G1 getAll/:user_id keeps its exact old shape (no status, no finishedAt)', async () => {
    const res = await request(server())
      .get(`/api/projects/getAll/${O.user_id}`)
      .set(bearer(O));
    expect(res.body.status).toBe('success');
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const p of res.body.data)
      expect(sorted(p)).toEqual(
        [
          'id',
          'project_id',
          'title',
          'description',
          'color',
          'colorLabel',
          'due_date',
          'createdAt',
          'updatedAt',
          'deletedAt',
          'user_id',
          'task_count',
          'task_completed',
        ].sort(),
      );
  });
});
