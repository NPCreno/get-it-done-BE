/**
 * R4a: server-made notifications (NotificationScheduleService) through the
 * real app: catch-up idempotence and scheduled createdAt, the switches,
 * the list route's catch-up and filter=unread, focus finished, halfway.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { NotificationScheduleService } from '../src/notifications/schedule/notification-schedule.service';
import { scheduleClock } from '../src/notifications/schedule/notification-clock';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);

interface Row {
  type: string;
  title: string;
  message: string;
  actionTarget: string | null;
  dedupeKey: string | null;
  createdAt: string;
}

describe('notification schedule (R4a)', () => {
  let app: INestApplication;
  let schedule: NotificationScheduleService;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
    schedule = app.get(NotificationScheduleService);
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });

  const rows = async (u: TestUser): Promise<Row[]> =>
    (
      await q(
        `SELECT type, title, message, "actionTarget", "dedupeKey",
                to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
           FROM notifications WHERE user_id = $1 AND "deletedAt" IS NULL
          ORDER BY "createdAt", id`,
        [u.user_id],
      )
    ).map((r) => r as Row);

  const createTask = async (
    u: TestUser,
    body: Record<string, unknown>,
  ): Promise<string> => {
    const res = await request(server())
      .post('/api/tasks/create')
      .set(bearer(u))
      .send({
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...body,
      });
    expect(res.body.status).toBe('success');
    return res.body.data.task_id as string;
  };
  const setPrefs = (u: TestUser, body: Record<string, unknown>) =>
    request(server())
      .patch('/api/users/me/preferences')
      .set(bearer(u))
      .send(body);

  // 10:00 in Singapore on Monday 30 Nov 2026.
  const NOW = new Date('2026-11-30T02:00:00.000Z');

  /** Due today, due Friday, due yesterday (open), completed yesterday; 30 focus min yesterday. */
  async function seedDay(u: TestUser): Promise<Record<string, string>> {
    const ids = {
      today: await createTask(u, { title: 'Ship the draft' }),
      friday: await createTask(u, { title: 'Call Sam' }),
      yesterday: await createTask(u, { title: 'Pick photos' }),
      doneYesterday: await createTask(u, { title: 'Send invoice' }),
      future: await createTask(u, { title: 'Later' }),
    };
    const due = (id: string, utcWall: string) =>
      q(`UPDATE task_instance_entity SET due_date = $2 WHERE task_id = $1`, [
        id,
        utcWall,
      ]);
    await due(ids.today, '2026-11-30 10:00:00'); // 18:00 SGT today
    await due(ids.friday, '2026-11-27 04:00:00'); // Fri 12:00 SGT
    await due(ids.yesterday, '2026-11-29 05:00:00'); // Sun 13:00 SGT
    await due(ids.future, '2026-12-03 05:00:00');
    await q(
      `UPDATE task_instance_entity SET status = 'Complete', "completedAt" = '2026-11-29T06:00:00Z'
        WHERE task_id = $1`,
      [ids.doneYesterday],
    );
    await q(
      `INSERT INTO focus_session_entity (user_id, client_id, started_at, ended_at, minutes)
       VALUES ($1, $2, '2026-11-29T03:00:00Z', '2026-11-29T03:30:00Z', 30)`,
      [u.user_id, randomUUID()],
    );
    await q(
      `UPDATE users SET "timeZone" = 'Asia/Singapore' WHERE user_id = $1`,
      [u.user_id],
    );
    return ids;
  }

  it('S1 catch-up makes each row once, stamped at its scheduled local time', async () => {
    const u = await signupAndLogin(app, 'sched1');
    const ids = await seedDay(u);
    const first = await schedule.catchUp(u.user_id, NOW);
    const second = await schedule.catchUp(u.user_id, NOW);
    expect(second).toEqual([]);
    const all = await rows(u);
    expect(all).toHaveLength(first.length);
    expect(all).toEqual([
      {
        type: 'dailySummary',
        title: "Yesterday's summary",
        message: '1 of 2 done and 30 min focused. Pick photos is still open.',
        actionTarget: '/dashboard',
        dedupeKey: 'summary:2026-11-29',
        createdAt: '2026-11-30T00:00:00.000Z',
      },
      expect.objectContaining({
        type: 'taskDue',
        createdAt: '2026-11-30T01:00:00.000Z',
      }),
      expect.objectContaining({ createdAt: '2026-11-30T01:00:00.000Z' }),
      expect.objectContaining({ createdAt: '2026-11-30T01:00:00.000Z' }),
      {
        type: 'info',
        title: 'Reminders are on',
        message:
          "You'll get a nudge at 09:00 about tasks due that day. You can change this in Settings.",
        actionTarget: '/profileSettings',
        dedupeKey: 'info:reminders-on',
        createdAt: '2026-11-30T02:00:00.000Z',
      },
    ]);
    const byKey = Object.fromEntries(all.map((r) => [r.dedupeKey, r]));
    expect(byKey[`due:${ids.today}:2026-11-30`]).toMatchObject({
      title: 'Ship the draft is due today',
      message: 'Due today.',
      actionTarget: '/dashboard',
    });
    expect(byKey[`overdue:${ids.friday}`].title).toBe(
      'Call Sam was due Friday',
    );
    expect(byKey[`overdue:${ids.yesterday}`].title).toBe(
      'Pick photos was due yesterday',
    );
    // A later hour the same day adds nothing.
    expect(
      await schedule.catchUp(u.user_id, new Date('2026-11-30T09:00:00Z')),
    ).toEqual([]);
  });

  it('S2 before 09:00 local only the summary; the switches are respected', async () => {
    const u = await signupAndLogin(app, 'sched2');
    await seedDay(u);
    expect((await setPrefs(u, { notifyTaskReminders: false })).status).toBe(
      200,
    );
    // 08:30 SGT
    await schedule.catchUp(u.user_id, new Date('2026-11-30T00:30:00Z'));
    expect((await rows(u)).map((r) => r.type)).toEqual(['dailySummary']);
    // 10:00, reminders still off: nothing new.
    expect(await schedule.catchUp(u.user_id, NOW)).toEqual([]);

    // Switched on: "Reminders are on" right away, then the reminders.
    expect((await setPrefs(u, { notifyTaskReminders: true })).status).toBe(200);
    expect((await rows(u)).map((r) => r.dedupeKey)).toContain(
      'info:reminders-on',
    );
    const made = await schedule.catchUp(u.user_id, NOW);
    expect(made.map((n) => n.type).sort()).toEqual([
      'taskDue',
      'taskDue',
      'taskDue',
    ]);
    // Off and on again: a second "Reminders are on", keyed by the local day.
    await setPrefs(u, { notifyTaskReminders: false });
    await setPrefs(u, { notifyTaskReminders: true });
    const info = (await rows(u)).filter((r) => r.type === 'info');
    expect(info.map((r) => r.dedupeKey)).toEqual([
      'info:reminders-on',
      expect.stringMatching(/^info:reminders-on:\d{4}-\d{2}-\d{2}$/),
    ]);

    const v = await signupAndLogin(app, 'sched2b');
    await seedDay(v);
    await setPrefs(v, { notifyDailySummary: false });
    await schedule.catchUp(v.user_id, NOW);
    expect((await rows(v)).map((r) => r.type)).not.toContain('dailySummary');
  });

  it('S3 nothing planned or done yesterday: no summary row', async () => {
    const u = await signupAndLogin(app, 'sched3');
    await q(
      `UPDATE users SET "notifyTaskReminders" = false WHERE user_id = $1`,
      [u.user_id],
    );
    expect(await schedule.catchUp(u.user_id, NOW)).toEqual([]);
  });

  it('S4 the list route catches up once (real clock) and filters unread', async () => {
    const u = await signupAndLogin(app, 'sched4');
    // A zone where it is now between 10:00 and 22:00, so the 09:00 reminder is due.
    const now = new Date();
    const tz = [
      'Pacific/Kiritimati',
      'Asia/Tokyo',
      'Asia/Kolkata',
      'Europe/London',
      'America/New_York',
      'America/Los_Angeles',
      'Pacific/Pago_Pago',
    ].find((z) => {
      const c = scheduleClock(now, z);
      const h = (now.getTime() - c.today.start.getTime()) / 3_600_000;
      return h >= 10 && h <= 22;
    })!;
    expect((await setPrefs(u, { timeZone: tz })).status).toBe(200);
    const id = await createTask(u, { title: 'Due by the list' });
    const noon = new Date(
      scheduleClock(now, tz).today.start.getTime() + 12 * 3_600_000,
    );
    await q(
      `UPDATE task_instance_entity SET due_date = ($2::timestamptz AT TIME ZONE 'UTC') WHERE task_id = $1`,
      [id, noon.toISOString()],
    );
    const list = (qs = '') =>
      request(server()).get(`/api/notifications${qs}`).set(bearer(u));
    const first = await list();
    expect(first.status).toBe(200);
    await list();
    await list('?limit=1');
    const due = (await rows(u)).filter((r) => r.type === 'taskDue');
    expect(due).toHaveLength(1);
    expect(due[0].title).toBe('Due by the list is due today');

    const items = first.body.data.items as {
      notif_id: string;
      type: string;
      actionTarget: string | null;
    }[];
    expect(items.map((i) => i.type).sort()).toEqual(['info', 'taskDue']);
    expect(first.body.data.unread_count).toBe(2);
    await request(server())
      .patch(`/api/notifications/${items[0].notif_id}/read`)
      .set(bearer(u));
    const unread = await list('?filter=unread');
    expect(unread.body.data.items).toHaveLength(1);
    expect(unread.body.data.items[0].notif_id).toBe(items[1].notif_id);
    expect(unread.body.data.unread_count).toBe(1);
    expect((await list('?filter=all')).body.data.items).toHaveLength(2);
    expect((await list('?filter=read')).status).toBe(400);
  });

  it('S5 clearing keeps deduped rows away; the list order follows createdAt', async () => {
    const u = await signupAndLogin(app, 'sched5');
    await seedDay(u);
    await schedule.catchUp(u.user_id, NOW);
    const res = await request(server())
      .get('/api/notifications')
      .set(bearer(u));
    const times = (res.body.data.items as { createdAt: string }[]).map(
      (i) => i.createdAt,
    );
    expect(times).toEqual([...times].sort().reverse());
    await request(server())
      .delete(`/api/notifications/clear/${u.user_id}`)
      .set(bearer(u));
    expect(await schedule.catchUp(u.user_id, NOW)).toEqual([]);
    expect(await rows(u)).toEqual([]);
  });

  it('S6 a new focus session adds one "finished" row; a repeat or the switch off adds none', async () => {
    const u = await signupAndLogin(app, 'sched6');
    const taskId = await createTask(u, { title: 'Write the draft' });
    const ended = new Date(Date.now() - 60_000);
    const body = {
      clientId: randomUUID(),
      startedAt: new Date(ended.getTime() - 25 * 60_000).toISOString(),
      endedAt: ended.toISOString(),
      minutes: 25,
      taskId,
    };
    const post = (b: Record<string, unknown>) =>
      request(server()).post('/api/focus-sessions').set(bearer(u)).send(b);
    expect((await post(body)).status).toBe(201);
    expect((await post(body)).status).toBe(200);
    const focus = (await rows(u)).filter((r) => r.type === 'focusFinished');
    expect(focus).toHaveLength(1);
    expect(focus[0]).toMatchObject({
      title: 'Focus session finished',
      message: 'Write the draft. Take five, then pick the next task.',
      actionTarget: '/dashboard',
      createdAt: ended.toISOString(),
    });
    await setPrefs(u, { notifyFocusFinished: false });
    expect((await post({ ...body, clientId: randomUUID() })).status).toBe(201);
    expect(
      (await rows(u)).filter((r) => r.type === 'focusFinished'),
    ).toHaveLength(1);
  });

  it('S7 past halfway fires once, for the owner and the members', async () => {
    const owner = await signupAndLogin(app, 'half_o');
    const member = await signupAndLogin(app, 'half_m');
    const proj = await request(server())
      .post('/api/projects/create')
      .set(bearer(owner))
      .send({
        title: 'Website relaunch',
        color: '#336699',
        colorLabel: 'Blue',
      });
    const pid = proj.body.data.project_id as string;
    expect(
      (
        await request(server())
          .post(`/api/chat/projects/${pid}/members`)
          .set(bearer(owner))
          .send({ username: member.username })
      ).status,
    ).toBeLessThan(300);
    const tasks: string[] = [];
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five'])
      tasks.push(await createTask(owner, { title, project_id: pid }));
    const complete = (u: TestUser, id: string) =>
      request(server())
        .patch(`/api/tasks/update-task-status/${id}/status/Complete`)
        .set(bearer(u));
    const halfway = async () =>
      q(
        `SELECT user_id, title, message, "actionTarget" FROM notifications
          WHERE type = 'projectProgress' AND "dedupeKey" = $1 ORDER BY user_id`,
        [`halfway:${pid}`],
      );
    const settle = async (n: number) => {
      for (let i = 0; i < 30 && (await halfway()).length < n; i++)
        await new Promise((r) => setTimeout(r, 100));
    };

    await complete(owner, tasks[0]);
    await complete(member, tasks[1]);
    await new Promise((r) => setTimeout(r, 500));
    expect(await halfway()).toEqual([]); // 2 of 5
    await complete(member, tasks[2]); // 3 of 5
    await settle(2);
    const got = await halfway();
    expect(got.map((r) => r.user_id).sort()).toEqual(
      [owner.user_id, member.user_id].sort(),
    );
    expect(got[0]).toMatchObject({
      title: 'Website relaunch is past halfway',
      message: '3 of 5 tasks done. Next up: Four.',
      actionTarget: `/projects/${pid}`,
    });
    await complete(owner, tasks[3]);
    await new Promise((r) => setTimeout(r, 500));
    expect(await halfway()).toHaveLength(2);
  });

  it('S8 the hourly run covers active users with a switch on', async () => {
    const u = await signupAndLogin(app, 'sched8');
    await seedDay(u);
    const off = await signupAndLogin(app, 'sched8off');
    await seedDay(off);
    await q(
      `UPDATE users SET "notifyTaskReminders" = false, "notifyDailySummary" = false WHERE user_id = $1`,
      [off.user_id],
    );
    await schedule.hourly(NOW);
    expect((await rows(u)).length).toBeGreaterThanOrEqual(5);
    expect(await rows(off)).toEqual([]);
  });
});
