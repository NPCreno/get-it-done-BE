/**
 * Validation behavior through the real global pipe, plus response fixture
 * capture. WRITE_FIXTURES=1 rewrites test/fixtures/responses/*.json (scrubbed:
 * deterministic ids, no emails) which the frontend vendors via contract:sync.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { API_CONTRACT } from '../src/common/api-contract';

const q = (sql: string, params: unknown[] = []) =>
  queryDb(BASE_URL, API_TEST_DB, sql, params);
const FIXTURES = join(__dirname, 'fixtures', 'responses');
const WRITE = process.env.WRITE_FIXTURES === '1';

/** Deterministic ids, fixed timestamps, no emails. Date-only strings are kept. */
function scrub(body: unknown): unknown {
  const maps = new Map<string, Map<string, string>>();
  const idRe = /^(user|PRJ|task|generatedTask|TMP|subTask|notif)-[\w-]+$/;
  const text = JSON.stringify(body, (_k, v) => {
    if (typeof v !== 'string') return v;
    const m = idRe.exec(v);
    if (m) {
      const prefix = m[1];
      if (!maps.has(prefix)) maps.set(prefix, new Map());
      const map = maps.get(prefix)!;
      if (!map.has(v))
        map.set(v, `${prefix}-${String(map.size + 1).padStart(9, '0')}`);
      return map.get(v);
    }
    // Bare uuids (task `id`, OPS-04) become stable placeholder uuids.
    if (/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)) {
      if (!maps.has('uuid')) maps.set('uuid', new Map());
      const map = maps.get('uuid')!;
      if (!map.has(v))
        map.set(
          v,
          `00000000-0000-4000-8000-${String(map.size + 1).padStart(12, '0')}`,
        );
      return map.get(v);
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v))
      return '2026-01-15T09:00:00.000Z';
    if (/@/.test(v)) return 'user@example.com';
    return v;
  });
  return JSON.parse(text);
}

function fixture(name: string, body: unknown) {
  if (!WRITE) return;
  mkdirSync(FIXTURES, { recursive: true });
  writeFileSync(
    join(FIXTURES, `${name}.json`),
    JSON.stringify(scrub(body), null, 2) + '\n',
    'utf8',
  );
}

/**
 * The 1st of the current month, 00:00 UTC: a start before today, so the
 * generator's window (today + 30 days, BUG-09a) always has instances,
 * whatever today's date is.
 */
const monthStart = () => {
  const d = new Date();
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1),
  ).toISOString();
};

describe('api contract (integration)', () => {
  let app: INestApplication;
  let A: TestUser;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
    A = await signupAndLogin(app, 'a');
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  const createTask = (body: Record<string, unknown>) =>
    request(server())
      .post('/api/tasks/create')
      .set(bearer(A))
      .send({
        title: 'Task',
        priority: 'Low',
        status: 'Pending',
        isRecurring: false,
        ...body,
      });

  describe('recurring validation', () => {
    const weekly = (extra: Record<string, unknown>) =>
      createTask({
        isRecurring: true,
        repeat_every: 'Week',
        start_date: new Date().toISOString(),
        ...extra,
      });

    it.each([[[]], [['']], [['Funday']], [['Monday', 'Monday']]])(
      'repeat_days %j -> 400',
      async (days) => {
        const res = await weekly({ repeat_days: days });
        expect(res.status).toBe(400);
        expect(Array.isArray(res.body.message)).toBe(true);
      },
    );

    it('missing repeat_days on a weekly task -> 400', async () => {
      expect((await weekly({})).status).toBe(400);
    });

    it('valid weekly days -> success; days stored only for Week', async () => {
      const ok = await weekly({ repeat_days: ['Monday', 'Friday'] });
      expect(ok.body.status).toBe('success');
      const daily = await createTask({
        isRecurring: true,
        repeat_every: 'Day',
        start_date: new Date().toISOString(),
        repeat_days: ['Monday'],
      });
      expect(daily.body.status).toBe('success');
      const rows = await q(
        'SELECT repeat_days FROM task_template_entity WHERE "taskTemplate_id" = $1',
        [daily.body.data.taskTemplate_id],
      );
      expect(rows[0].repeat_days).toBeNull();
    });

    it('non-recurring ignores stray recurrence fields', async () => {
      const res = await createTask({ repeat_days: [''], repeat_every: 'Nope' });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('success');
    });

    it('end_date before start_date -> 400', async () => {
      const res = await createTask({
        isRecurring: true,
        repeat_every: 'Day',
        start_date: '2026-02-10T00:00:00.000Z',
        end_date: '2026-02-01T00:00:00.000Z',
      });
      expect(res.status).toBe(400);
    });
  });

  describe('input validation', () => {
    it('invalid date -> 400 with an array message', async () => {
      const res = await createTask({ due_date: 'garbage' });
      expect(res.status).toBe(400);
      expect(Array.isArray(res.body.message)).toBe(true);
    });

    it('ISO date strings are accepted', async () => {
      const res = await createTask({ due_date: '2026-03-01T10:00:00.000Z' });
      expect(res.body.status).toBe('success');
    });

    it('bad enum values -> 400', async () => {
      expect((await createTask({ priority: 'Urgent' })).status).toBe(400);
      expect((await createTask({ status: 'Overdue' })).status).toBe(400);
    });

    it('bulk endpoints reject invalid items with 400', async () => {
      const t = await request(server())
        .post('/api/tasks/bulk-create')
        .set(bearer(A))
        .send([
          {
            title: 'ok',
            priority: 'Low',
            status: 'Pending',
            isRecurring: false,
          },
          { title: 'x', priority: 'Bad' },
        ]);
      expect(t.status).toBe(400);
      const s = await request(server())
        .post('/api/tasks/bulk-create-subtasks')
        .set(bearer(A))
        .send([{ task_id: 'task-1', title: '', status: 'Pending' }]);
      expect(s.status).toBe(400);
    });

    it('login with a missing password -> 400', async () => {
      const res = await request(server())
        .post('/api/user/loginUsername')
        .send({ username: A.username });
      expect(res.status).toBe(400);
    });

    it('update with a bad theme or boolean string -> 400', async () => {
      expect(
        (
          await request(server())
            .patch(`/api/user/update/${A.user_id}`)
            .set(bearer(A))
            .send({ theme: 'neon' })
        ).status,
      ).toBe(400);
      expect(
        (
          await request(server())
            .patch(`/api/user/update/${A.user_id}`)
            .set(bearer(A))
            .send({ soundFx: 'yes' })
        ).status,
      ).toBe(400);
    });
  });

  describe('accounts', () => {
    it('signup ignores a client tier; password is stored hashed and login works', async () => {
      const res = await request(server()).post('/api/user/create').send({
        fullname: 'Tier Test',
        username: 'tier_test',
        email: 'tier@example.com',
        password: 'secret12',
        tier: 'premium',
        role: 'admin',
      });
      expect(res.body.status).toBe('success');
      const row = (
        await q(
          "SELECT tier, role, password FROM users WHERE username = 'tier_test'",
        )
      )[0];
      expect(row.tier).toBe('free');
      expect(row.role).toBe('standard');
      expect(row.password).toMatch(/^\$2[aby]\$/);
      const login = await request(server())
        .post('/api/user/loginUsername')
        .send({ username: 'tier_test', password: 'secret12' });
      expect(login.status).toBe(201);
    });

    it('password change is hashed, login works with the new one, old one fails', async () => {
      const u = await signupAndLogin(app, 'pw');
      // R4a: the change-password form, no six-month rule.
      const res = await request(server())
        .post('/api/users/me/password')
        .set(bearer(u))
        .send({ currentPassword: u.password, newPassword: 'newpass99' });
      expect(res.status).toBe(200);
      const row = (
        await q('SELECT password FROM users WHERE user_id = $1', [u.user_id])
      )[0];
      expect(row.password).toMatch(/^\$2[aby]\$/);
      expect(
        (
          await request(server())
            .post('/api/user/loginUsername')
            .send({ username: u.username, password: 'newpass99' })
        ).status,
      ).toBe(201);
      expect(
        (
          await request(server())
            .post('/api/user/loginUsername')
            .send({ username: u.username, password: u.password })
        ).status,
      ).toBe(401);
    });

    it('duplicate username on update -> 409', async () => {
      const u = await signupAndLogin(app, 'dup');
      await q(
        'UPDATE users SET "identityChangedAt" = now() - interval \'1 year\' WHERE user_id = $1',
        [u.user_id],
      );
      const res = await request(server())
        .patch(`/api/user/update/${u.user_id}`)
        .set(bearer(u))
        .send({ username: A.username });
      expect(res.status).toBe(409);
    });

    it('loginEmail works', async () => {
      const res = await request(server())
        .post('/api/user/loginEmail')
        .send({ email: A.email, password: A.password });
      expect(res.status).toBe(201);
    });
  });

  describe('auth endpoints are not stripped by the global pipe', () => {
    it('refresh returns tokens and logout revokes the family', async () => {
      const login = await request(server())
        .post('/api/user/loginUsername')
        .send({ username: A.username, password: A.password });
      const refreshed = await request(server())
        .post('/api/auth/refresh')
        .send({ refreshToken: login.body.data.refresh_token });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.access_token).toBeTruthy();
      const out = await request(server())
        .post('/api/auth/logout')
        .send({ refreshToken: refreshed.body.data.refresh_token });
      expect(out.status).toBe(204);
      const again = await request(server())
        .post('/api/auth/refresh')
        .send({ refreshToken: refreshed.body.data.refresh_token });
      expect(again.status).toBe(401);
    });
  });

  describe('lists and shapes', () => {
    it('new user: empty lists are success; dashboard counts are integers', async () => {
      const c = await signupAndLogin(app, 'empty');
      // R4a: with reminders on, the first list adds "Reminders are on"
      // (test/notification-schedule.int-spec.ts); this fixture stays empty.
      await q(
        'UPDATE users SET "notifyTaskReminders" = false WHERE user_id = $1',
        [c.user_id],
      );
      const tasks = await request(server())
        .get(`/api/tasks/getTasksByUser/${c.user_id}`)
        .set(bearer(c));
      expect(tasks.body.status).toBe('success');
      expect(tasks.body.data).toEqual([]);
      const projects = await request(server())
        .get(`/api/projects/getAll/${c.user_id}`)
        .set(bearer(c));
      expect(projects.body.status).toBe('success');
      expect(projects.body.data).toEqual([]);
      const dash = await request(server())
        .get(`/api/tasks/getDashboardData/${c.user_id}`)
        .set(bearer(c));
      expect(dash.body.status).toBe('success');
      for (const v of Object.values(dash.body.data))
        expect(Number.isInteger(v)).toBe(true);
      fixture('dashboard-empty', dash.body);
      fixture('tasks-empty', tasks.body);
      fixture('projects-empty', projects.body);
      const notifs = await request(server())
        .get('/api/notifications')
        .set(bearer(c));
      expect(notifs.body).toEqual({
        status: 'success',
        data: { items: [], unread_count: 0, next_cursor: null },
      });
      fixture('notifications-empty', notifs.body);
    });

    it('notifications list shape; captures fixture', async () => {
      const d = await signupAndLogin(app, 'notif');
      const t = await request(server())
        .post('/api/tasks/create')
        .set(bearer(d))
        .send({
          title: 'Task',
          priority: 'Low',
          status: 'Pending',
          isRecurring: false,
        });
      await request(server())
        .patch(
          `/api/tasks/update-task-status/${t.body.data.task_id}/status/Complete`,
        )
        .set(bearer(d));
      await new Promise((r) => setTimeout(r, 800));
      const res = await request(server())
        .get('/api/notifications')
        .set(bearer(d));
      expect(res.body.status).toBe('success');
      expect(res.body.data.items.length).toBeGreaterThan(0);
      fixture('notifications-list', res.body);
    });

    it('chat unread and mark-read shapes; captures fixtures (FEAT-08a)', async () => {
      const owner = await signupAndLogin(app, 'unreadowner');
      const member = await signupAndLogin(app, 'unreadmember');
      const proj = await request(server())
        .post('/api/projects/create')
        .set(bearer(owner))
        .send({ title: 'Shared', color: '#3366ff', colorLabel: 'Blue' });
      const pid = proj.body.data.project_id as string;
      await request(server())
        .post(`/api/chat/projects/${pid}/members`)
        .set(bearer(owner))
        .send({ username: member.username });
      let last = '';
      for (const body of ['one', 'two']) {
        const m = await request(server())
          .post(`/api/chat/projects/${pid}/messages`)
          .set(bearer(member))
          .send({ body });
        last = m.body.data.id as string;
      }
      const unread = await request(server())
        .get('/api/chat/unread')
        .set(bearer(owner));
      expect(unread.body).toEqual({
        status: 'success',
        data: { items: [{ project_id: pid, unread_count: 2 }], total: 2 },
      });
      fixture('chat-unread', unread.body);
      const read = await request(server())
        .put(`/api/chat/projects/${pid}/read`)
        .set(bearer(owner))
        .send({ message_id: last });
      expect(read.status).toBe(200);
      expect(Object.keys(read.body.data).sort()).toEqual([
        'last_read_at',
        'project_id',
      ]);
      fixture('chat-read', read.body);
    });

    it('personal access tokens (FEAT-07a): exact keys; captures fixtures', async () => {
      const keys = API_CONTRACT.tokens.fields;
      const created = await request(server())
        .post('/api/tokens')
        .set(bearer(A))
        .send({ name: 'Claude Code', expires_in_days: 90 });
      expect(created.status).toBe(201);
      expect(Object.keys(created.body.data).sort()).toEqual(
        [...keys.createdToken].sort(),
      );
      await request(server())
        .post('/api/tokens')
        .set(bearer(A))
        .send({ name: 'Cursor', expires_in_days: null });
      const list = await request(server()).get('/api/tokens').set(bearer(A));
      for (const t of list.body.data)
        expect(Object.keys(t).sort()).toEqual([...keys.token].sort());
      const revoked = await request(server())
        .delete(`/api/tokens/${created.body.data.id}`)
        .set(bearer(A));
      expect(Object.keys(revoked.body.data).sort()).toEqual(
        [...keys.token].sort(),
      );
      // Never write a real-looking secret into a committed file.
      const fake = (b: unknown) =>
        JSON.parse(
          JSON.stringify(b)
            .replace(
              /gid_pat_[0-9A-Za-z]{10}_[A-Za-z0-9_-]{43}/g,
              `gid_pat_AAAAAAAAAA_${'A'.repeat(43)}`,
            )
            .replace(/"prefix":"[0-9A-Za-z]{10}"/g, '"prefix":"AAAAAAAAAA"'),
        ) as unknown;
      fixture('token-created', fake(created.body));
      fixture('tokens-list', fake(list.body));
      fixture('token-revoked', fake(revoked.body));
    });

    it('getTasksByUser includes project_id; captures fixtures', async () => {
      const proj = await request(server())
        .post('/api/projects/create')
        .set(bearer(A))
        .send({
          title: 'Fixture project',
          description: 'desc',
          color: '#336699',
          colorLabel: 'Blue',
        });
      const pid = proj.body.data.project_id;
      // a project with every nullable column null, inserted directly
      await q(
        'INSERT INTO project_entity (project_id, user_id, title, description, color, "colorLabel", due_date) VALUES (\'PRJ-000000999\', $1, NULL, NULL, NULL, NULL, NULL)',
        [A.user_id],
      );

      const full = await createTask({
        title: 'With everything',
        description: 'details',
        project_id: pid,
        priority: 'High',
        due_date: new Date().toISOString(),
      });
      await createTask({ title: 'Bare task' });
      await request(server())
        .post('/api/tasks/createSubTask')
        .set(bearer(A))
        .send({
          task_id: full.body.data.task_id,
          title: 'First sub',
          status: 'Pending',
        });
      await createTask({
        isRecurring: true,
        repeat_every: 'Day',
        title: 'Daily',
        start_date: monthStart(),
      });
      const done = await createTask({
        title: 'Will complete',
        project_id: pid,
      });
      await request(server())
        .patch(
          `/api/tasks/update-task-status/${done.body.data.task_id}/status/Complete`,
        )
        .set(bearer(A));
      await createTask({
        title: 'Null-title project task',
        project_id: 'PRJ-000000999',
      }); // refused: not owned? it is owned by A

      const now = new Date();
      const start = new Date(
        now.getFullYear(),
        now.getMonth(),
        1,
      ).toISOString();
      const end = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        0,
        23,
        59,
        59,
      ).toISOString();

      const list = await request(server())
        .get(`/api/tasks/getTasksByUser/${A.user_id}`)
        .query({ startDate: start, endDate: end })
        .set(bearer(A));
      expect(list.body.status).toBe('success');
      const byTitle = (t: string) =>
        list.body.data.find((x: { title: string }) => x.title === t);
      expect(byTitle('With everything').project_id).toBe(pid);
      expect(byTitle('Bare task').project_id).toBeNull();
      expect(byTitle('Bare task').description).toBeNull();
      expect(byTitle('With everything').subInstances).toHaveLength(1);
      expect(byTitle('Bare task').subInstances).toEqual([]);
      const recurring = list.body.data.find(
        (x: { template_id: string | null }) => x.template_id,
      );
      expect(recurring).toBeTruthy();
      // FEAT-15a: every row carries the board key (null until reordered).
      for (const row of list.body.data) expect(row).toHaveProperty('position');
      fixture('tasks-list', list.body);

      const byProj = await request(server())
        .get(`/api/tasks/getTasksByProj/${pid}`)
        .query({ startDate: start, endDate: end })
        .set(bearer(A));
      expect(byProj.body.length).toBeGreaterThan(0);
      expect(byProj.body[0].project_id).toBe(pid);
      fixture('tasks-by-project', byProj.body);

      // BUG-10: one row per repeating task with `repeats=series`.
      await createTask({
        isRecurring: true,
        repeat_every: 'Day',
        title: 'Daily on the board',
        project_id: pid,
        start_date: new Date().toISOString(),
      });
      const series = await request(server())
        .get(`/api/tasks/getTasksByProj/${pid}`)
        .query({ startDate: start, endDate: end, repeats: 'series' })
        .set(bearer(A));
      expect(series.status).toBe(200);
      const repeating = series.body.filter(
        (x: { repeat: unknown }) => x.repeat,
      );
      expect(repeating.length).toBeGreaterThan(0);
      for (const row of series.body) {
        for (const f of API_CONTRACT.tasks.fields.series) {
          expect(row).toHaveProperty(f);
        }
      }
      fixture('tasks-by-project-series', series.body);

      // FEAT-09a: PATCH :task_id/assignee answers {status, data: task row}
      const assigned = await request(server())
        .patch(`/api/tasks/${byTitle('With everything').task_id}/assignee`)
        .set(bearer(A))
        .send({ assignee_id: A.user_id });
      expect(assigned.status).toBe(200);
      expect(assigned.body.data).toMatchObject({
        assignee_id: A.user_id,
        assignee_username: A.username,
        can_delete: true,
      });
      fixture('task-assignee', assigned.body);

      // FEAT-22a: PATCH :task_id/star and GET starred
      const starredOne = await request(server())
        .patch(`/api/tasks/${byTitle('With everything').task_id}/star`)
        .set(bearer(A))
        .send({ starred: true });
      expect(starredOne.status).toBe(200);
      expect(Object.keys(starredOne.body.data).sort()).toEqual(
        [...API_CONTRACT.tasks.fields.starResult].sort(),
      );
      fixture('task-star', starredOne.body);
      await request(server())
        .patch(`/api/tasks/${repeating[0].task_id}/star`)
        .set(bearer(A))
        .send({ starred: true });
      const starredList = await request(server())
        .get('/api/tasks/starred')
        .set(bearer(A));
      expect(starredList.status).toBe(200);
      expect(starredList.body.data).toHaveLength(2);
      fixture('tasks-starred', starredList.body);

      // FEAT-26: PUT :task_id/tags, PUT tags/filters, GET tags, GET :id/tasks
      const T = API_CONTRACT.tags.fields;
      const tagged = await request(server())
        .put(`/api/tasks/${byTitle('With everything').task_id}/tags`)
        .set(bearer(A))
        .send({ tags: ['errand', 'Deep work'] });
      expect(tagged.status).toBe(200);
      expect(Object.keys(tagged.body.data)).toEqual([...T.taskTags]);
      fixture('task-tags', tagged.body);
      const filter = await request(server())
        .put('/api/tags/filters')
        .set(bearer(A))
        .send({ list: 'today', tags: tagged.body.data.tags, match: 'any' });
      expect(filter.status).toBe(200);
      expect(Object.keys(filter.body.data)).toEqual([...T.filter]);
      const tags = await request(server()).get('/api/tags').set(bearer(A));
      expect(Object.keys(tags.body.data)).toEqual([...T.all]);
      expect(Object.keys(tags.body.data.tags[0])).toEqual([...T.tag]);
      expect(tags.body.data.filters).toEqual([filter.body.data]);
      fixture('tags', tags.body);
      const withTag = await request(server())
        .get(`/api/tags/${tagged.body.data.tags[0]}/tasks`)
        .set(bearer(A));
      expect(withTag.body.data).toHaveLength(1);
      fixture('tasks-tagged', withTag.body);

      // FEAT-23a: PUT and GET sorts
      const sorted = await request(server())
        .put('/api/tasks/sorts')
        .set(bearer(A))
        .send({
          list: 'today',
          field: 'manual',
          dir: 'asc',
          order: [
            byTitle('With everything').task_id,
            byTitle('Bare task').task_id,
          ],
        });
      expect(sorted.status).toBe(200);
      expect(Object.keys(sorted.body.data)).toEqual([
        ...API_CONTRACT.sorts.fields.saved,
      ]);
      const sortsList = await request(server())
        .get('/api/tasks/sorts')
        .set(bearer(A));
      expect(sortsList.body.data).toEqual([sorted.body.data]);
      fixture('task-sorts', sortsList.body);

      // FEAT-27: PUT and GET table-views
      const view = await request(server())
        .put('/api/table-views')
        .set(bearer(A))
        .send({
          list: `project:${pid}`,
          filters: {
            status: 'all',
            priority: ['High'],
            due: ['week'],
            projects: [],
            tags: [],
            match: 'all',
          },
          group: 'due',
          sort: { field: 'due', dir: 'asc' },
          columns: [
            { id: 'due', width: 180, hidden: false },
            { id: 'repeat', width: null, hidden: true },
          ],
        });
      expect(view.status).toBe(200);
      const VF = API_CONTRACT.tableViews.fields;
      expect(Object.keys(view.body.data)).toEqual([...VF.saved]);
      expect(Object.keys(view.body.data.filters)).toEqual([...VF.filters]);
      expect(Object.keys(view.body.data.sort)).toEqual([...VF.sort]);
      expect(Object.keys(view.body.data.columns[0])).toEqual([...VF.column]);
      const views = await request(server())
        .get('/api/table-views')
        .set(bearer(A));
      expect(views.body.data).toEqual([view.body.data]);
      fixture('table-views', views.body);

      // FEAT-29: POST and GET task-comments/task/:task_id
      const commentsOn = `/api/task-comments/task/${byTitle('With everything').task_id}`;
      const comment = await request(server())
        .post(commentsOn)
        .set(bearer(A))
        .send({ body: 'Ask about the cover first.' });
      expect(comment.status).toBe(201);
      fixture('task-comment', comment.body);
      const timeline = await request(server()).get(commentsOn).set(bearer(A));
      expect(Object.keys(timeline.body.data)).toEqual([
        ...API_CONTRACT.comments.fields.timeline,
      ]);
      fixture('task-comments', timeline.body);

      // FEAT-15a: PATCH :task_id/position and GET/PUT :project_id/filters
      const moved = await request(server())
        .patch(`/api/tasks/${byTitle('With everything').task_id}/position`)
        .set(bearer(A))
        .send({ projectId: pid });
      expect(moved.status).toBe(200);
      expect(Object.keys(moved.body.data).sort()).toEqual(
        [...API_CONTRACT.boards.fields.moved].sort(),
      );
      fixture('task-position', moved.body);
      const savedFilters = await request(server())
        .put(`/api/projects/${pid}/filters`)
        .set(bearer(A))
        .send({
          filters: {
            status: ['Pending'],
            priority: ['High', 'Low'],
            due: ['week'],
            assignee: 'anyone',
            q: 'case study',
          },
          sort: 'due',
        });
      expect(savedFilters.status).toBe(200);
      expect(Object.keys(savedFilters.body.data)).toEqual([
        ...API_CONTRACT.boards.fields.saved,
      ]);
      fixture('board-filters', savedFilters.body);

      const projects = await request(server())
        .get(`/api/projects/getAll/${A.user_id}`)
        .set(bearer(A));
      expect(projects.body.status).toBe('success');
      expect(
        projects.body.data.some(
          (p: { title: string | null }) => p.title === null,
        ),
      ).toBe(true);
      fixture('projects-list', projects.body);
      fixture(
        'project-single',
        (await request(server()).get(`/api/projects/${pid}`).set(bearer(A)))
          .body,
      );
      fixture(
        'project-null-fields',
        (
          await request(server())
            .get('/api/projects/PRJ-000000999')
            .set(bearer(A))
        ).body,
      );

      fixture(
        'user-set',
        await request(server())
          .get(`/api/user/get/${A.user_id}`)
          .set(bearer(A))
          .then((r) => {
            return r.body;
          }),
      );
      const second = await signupAndLogin(app, 'nulltheme');
      await q(
        'UPDATE users SET theme = NULL, "soundFx" = NULL, "enableNotifications" = NULL WHERE user_id = $1',
        [second.user_id],
      );
      fixture(
        'user-null-prefs',
        (
          await request(server())
            .get(`/api/user/get/${second.user_id}`)
            .set(bearer(second))
        ).body,
      );

      const dash = await request(server())
        .get(`/api/tasks/getDashboardData/${A.user_id}`)
        .query({ startDate: start, endDate: end })
        .set(bearer(A));
      fixture('dashboard', dash.body);

      const heat = await request(server())
        .get(`/api/tasks/calendar-heatmap/${A.user_id}`)
        .query({ month: now.getMonth() + 1, year: now.getFullYear() })
        .set(bearer(A));
      fixture('heatmap-month', heat.body);
      const weekStart = new Date(now.getTime() - 6 * 86400000).toISOString();
      const trend = await request(server())
        .get(`/api/tasks/completion-trend/${A.user_id}`)
        .query({ startDate: weekStart, endDate: now.toISOString() })
        .set(bearer(A));
      fixture('trend-week', trend.body);
      const dist = await request(server())
        .get(`/api/tasks/task-distribution/${A.user_id}`)
        .query({ month: now.getMonth() + 1, year: now.getFullYear() })
        .set(bearer(A));
      fixture('distribution', dist.body);
      const streak = await request(server())
        .get(`/api/tasks/streak/${A.user_id}`)
        .set(bearer(A));
      // R6a: count unchanged, four fields added.
      expect(Object.keys(streak.body.data).sort()).toEqual(
        [...API_CONTRACT.dashboard.fields.streak].sort(),
      );
      fixture('streak', streak.body);
      const today = await request(server())
        .get(`/api/tasks/today/${A.user_id}`)
        .set(bearer(A));
      expect(Object.keys(today.body.data).sort()).toEqual(
        [...API_CONTRACT.dashboard.fields.today].sort(),
      );
      fixture('today', today.body);
      const month = await request(server())
        .get(`/api/tasks/month/${A.user_id}`)
        .query({ month: new Date().toISOString().slice(0, 7), tz: 'UTC' })
        .set(bearer(A));
      expect(Object.keys(month.body.data).sort()).toEqual(
        [...API_CONTRACT.dashboard.fields.month].sort(),
      );
      fixture('month', month.body);
      // RD-5a: the month in review and the account preferences.
      const review = await request(server())
        .get(`/api/review/month/${A.user_id}`)
        .query({ month: new Date().toISOString().slice(0, 7), tz: 'UTC' })
        .set(bearer(A));
      expect(Object.keys(review.body.data).sort()).toEqual(
        [...API_CONTRACT.review.fields.month].sort(),
      );
      fixture('review-month', review.body);
      const preferences = await request(server())
        .get('/api/users/me/preferences')
        .set(bearer(A));
      expect(Object.keys(preferences.body.data)).toEqual([
        ...API_CONTRACT.account.fields.preferences,
      ]);
      fixture('preferences', preferences.body);
    });
  });
});
