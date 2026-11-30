import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as rules from '../notification.rules.json';
import { scheduleClock, userZone, weekdayOf } from './notification-clock';
import {
  dailySummaryNotification,
  dedupeKeys,
  dueTodayNotification,
  focusFinishedNotification,
  formatFocus,
  isPastHalfway,
  overdueNotification,
  projectProgressNotification,
  remindersOnNotification,
} from './notification-copy';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  TIME_ZONE_INVALID,
  UpdatePreferencesDto,
} from 'src/user/dto/account.dto';

const at = new Date('2026-11-30T01:00:00.000Z');

describe('R4a notification copy', () => {
  const task = {
    taskId: 'task-1',
    title: 'Write the About page',
    projectId: 'PRJ-1',
    projectTitle: 'Website relaunch',
    sessions: 0,
  };

  it('due today: project, no project, sessions singular and plural', () => {
    const n = dueTodayNotification(task, '2026-11-30', at);
    expect(n).toMatchObject({
      type: 'taskDue',
      title: 'Write the About page is due today',
      message: 'In Website relaunch.',
      actionTarget: '/projects/PRJ-1',
      dedupeKey: 'due:task-1:2026-11-30',
      createdAt: at,
    });
    expect(
      dueTodayNotification({ ...task, sessions: 1 }, '2026-11-30', at).message,
    ).toBe('In Website relaunch. 1 focus session so far.');
    expect(
      dueTodayNotification({ ...task, sessions: 3 }, '2026-11-30', at).message,
    ).toBe('In Website relaunch. 3 focus sessions so far.');
    const solo = dueTodayNotification(
      { ...task, projectId: null, projectTitle: null, sessions: 2 },
      '2026-11-30',
      at,
    );
    expect(solo.message).toBe('Due today. 2 focus sessions so far.');
    expect(solo.actionTarget).toBe('/dashboard');
  });

  it('overdue: weekday or yesterday, keyed once per task', () => {
    const base = { taskId: 'task-2', title: 'Call Sam', projectId: null };
    expect(
      overdueNotification({ ...base, dueWeekday: 'Friday' }, at),
    ).toMatchObject({
      title: 'Call Sam was due Friday',
      message: 'Give it a new day, or leave it where it is.',
      dedupeKey: 'overdue:task-2',
      actionTarget: '/dashboard',
    });
    expect(overdueNotification({ ...base, dueWeekday: null }, at).title).toBe(
      'Call Sam was due yesterday',
    );
  });

  it('daily summary: focus, no focus, everything done, nothing planned', () => {
    const s = {
      planned: 5,
      done: 3,
      focusMinutes: 65,
      firstOpenTitle: 'Draft',
    };
    expect(dailySummaryNotification(s, '2026-11-29', at)).toMatchObject({
      type: 'dailySummary',
      title: "Yesterday's summary",
      message: '3 of 5 done and 1 h 05 min focused. Draft is still open.',
      dedupeKey: 'summary:2026-11-29',
      actionTarget: '/dashboard',
    });
    expect(
      dailySummaryNotification({ ...s, focusMinutes: 0 }, '2026-11-29', at)!
        .message,
    ).toBe('3 of 5 done. Draft is still open.');
    expect(
      dailySummaryNotification(
        { planned: 2, done: 2, focusMinutes: 25, firstOpenTitle: null },
        '2026-11-29',
        at,
      )!.message,
    ).toBe('2 of 2 done and 25 min focused. Everything you planned is done.');
    expect(
      dailySummaryNotification(
        { planned: 0, done: 0, focusMinutes: 50, firstOpenTitle: null },
        '2026-11-29',
        at,
      ),
    ).toBeNull();
  });

  it('formatFocus', () => {
    expect(formatFocus(5)).toBe('5 min');
    expect(formatFocus(60)).toBe('1 h 00 min');
    expect(formatFocus(125)).toBe('2 h 05 min');
  });

  it('focus finished: with and without a task, stamped at endedAt', () => {
    const endedAt = new Date('2026-11-30T02:40:00.000Z');
    expect(
      focusFinishedNotification({
        sessionId: 's1',
        taskTitle: 'Write the draft',
        projectId: 'PRJ-1',
        endedAt,
      }),
    ).toMatchObject({
      type: 'focusFinished',
      title: 'Focus session finished',
      message: 'Write the draft. Take five, then pick the next task.',
      actionTarget: '/projects/PRJ-1',
      dedupeKey: 'focus:s1',
      createdAt: endedAt,
    });
    const bare = focusFinishedNotification({
      sessionId: 's2',
      taskTitle: null,
      projectId: null,
      endedAt,
    });
    expect(bare.message).toBe('Take five, then pick the next task.');
    expect(bare.actionTarget).toBe('/dashboard');
  });

  it('halfway: 4+ tasks and done*2 >= total; next up optional', () => {
    expect(isPastHalfway(1, 2)).toBe(false); // too few tasks
    expect(isPastHalfway(1, 4)).toBe(false);
    expect(isPastHalfway(2, 4)).toBe(true);
    expect(isPastHalfway(3, 7)).toBe(false);
    expect(isPastHalfway(4, 7)).toBe(true);
    const p = {
      projectId: 'PRJ-1',
      projectTitle: 'Website relaunch',
      done: 4,
      total: 7,
      nextTitle: 'Pick photos',
    };
    expect(projectProgressNotification(p, at)).toMatchObject({
      type: 'projectProgress',
      title: 'Website relaunch is past halfway',
      message: '4 of 7 tasks done. Next up: Pick photos.',
      dedupeKey: 'halfway:PRJ-1',
      actionTarget: '/projects/PRJ-1',
    });
    expect(
      projectProgressNotification({ ...p, nextTitle: null }, at)!.message,
    ).toBe('4 of 7 tasks done.');
    expect(projectProgressNotification({ ...p, done: 3 }, at)).toBeNull();
  });

  it('reminders on', () => {
    expect(remindersOnNotification(dedupeKeys.remindersOn, at)).toMatchObject({
      type: 'info',
      title: 'Reminders are on',
      message:
        "You'll get a nudge at 09:00 about tasks due that day. You can change this in Settings.",
      actionTarget: '/profileSettings',
      dedupeKey: 'info:reminders-on',
    });
    expect(dedupeKeys.remindersOnAgain('2026-11-30')).toBe(
      'info:reminders-on:2026-11-30',
    );
  });

  it('dedupe keys fit varchar(120) with uuid ids', () => {
    const id = `task-${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`;
    for (const k of [
      dedupeKeys.due(id, '2026-11-30'),
      dedupeKeys.overdue(id),
      dedupeKeys.summary('2026-11-30'),
      dedupeKeys.focus('00000000-0000-4000-8000-000000000000'),
      dedupeKeys.halfway(`PRJ-${id}`),
    ])
      expect(k.length).toBeLessThanOrEqual(120);
  });

  it('award messages carry no leading emoji', () => {
    const messages: string[] = [];
    for (const group of rules.notifTypes)
      for (const list of Object.values(group))
        for (const r of list as { message: string }[]) messages.push(r.message);
    expect(messages.length).toBeGreaterThan(10);
    for (const m of messages)
      expect(m).not.toMatch(/^\p{Extended_Pictographic}/u);
    expect(messages).toContain(
      "You've completed {count} tasks! Keep up the great work!",
    );
  });
});

describe('R4a schedule clock', () => {
  it('UTC+8: 09:00 and 08:00 local are 01:00 and 00:00 UTC', () => {
    const c = scheduleClock(new Date('2026-11-30T00:59:00Z'), 'Asia/Singapore');
    expect(c.today.date).toBe('2026-11-30');
    expect(c.yesterday.date).toBe('2026-11-29');
    expect(c.today.start.toISOString()).toBe('2026-11-29T16:00:00.000Z');
    expect(c.reminderAt.toISOString()).toBe('2026-11-30T01:00:00.000Z');
    expect(c.summaryAt.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    // 08:59 local: the summary is due, the reminders are not yet.
    expect(c.now >= c.summaryAt).toBe(true);
    expect(c.now >= c.reminderAt).toBe(false);
    const after = scheduleClock(
      new Date('2026-11-30T01:00:00Z'),
      'Asia/Singapore',
    );
    expect(after.now >= after.reminderAt).toBe(true);
  });

  it('UTC-5: 09:00 local is 14:00 UTC; late evening is still the same day', () => {
    const c = scheduleClock(
      new Date('2026-12-01T03:30:00Z'),
      'America/New_York',
    );
    expect(c.today.date).toBe('2026-11-30');
    expect(c.reminderAt.toISOString()).toBe('2026-11-30T14:00:00.000Z');
    expect(c.summaryAt.toISOString()).toBe('2026-11-30T13:00:00.000Z');
    const early = scheduleClock(
      new Date('2026-11-30T12:59:00Z'),
      'America/New_York',
    );
    expect(early.now >= early.summaryAt).toBe(false);
  });

  it('first of the month: yesterday rolls back; lookback is 7 days', () => {
    const c = scheduleClock(new Date('2026-12-01T10:00:00Z'), 'UTC');
    expect(c.yesterday.date).toBe('2026-11-30');
    expect(c.lookbackStart.toISOString()).toBe('2026-11-24T00:00:00.000Z');
  });

  it('userZone falls back to UTC; weekdayOf', () => {
    expect(userZone(null)).toBe('UTC');
    expect(userZone('Mars/Base')).toBe('UTC');
    expect(userZone('Asia/Manila')).toBe('Asia/Manila');
    expect(weekdayOf(new Date('2026-11-27T20:00:00Z'), 'Asia/Manila')).toBe(
      'Saturday',
    );
    expect(weekdayOf(new Date('2026-11-27T20:00:00Z'), 'UTC')).toBe('Friday');
  });
});

describe('R4a account DTOs', () => {
  const errors = (cls: new () => object, body: Record<string, unknown>) =>
    validateSync(plainToInstance(cls, body), {
      whitelist: true,
      forbidUnknownValues: true,
    });
  const props = (cls: new () => object, body: Record<string, unknown>) =>
    errors(cls, body).map((e) => e.property);

  it('preferences: any subset of booleans; never null', () => {
    expect(props(UpdatePreferencesDto, {})).toEqual([]);
    expect(
      props(UpdatePreferencesDto, {
        notifyTaskReminders: false,
        notifyFocusFinished: true,
        notifyDailySummary: false,
        notifyWeeklyRecap: true,
      }),
    ).toEqual([]);
    for (const v of [null, 'true', 1])
      expect(props(UpdatePreferencesDto, { notifyDailySummary: v })).toEqual([
        'notifyDailySummary',
      ]);
  });

  it('preferences: timeZone is an IANA name or null', () => {
    for (const tz of ['Asia/Manila', 'America/New_York', 'UTC', null])
      expect(props(UpdatePreferencesDto, { timeZone: tz })).toEqual([]);
    for (const tz of ['Mars/Base', '', '+08:00', 8]) {
      const e = errors(UpdatePreferencesDto, { timeZone: tz });
      expect(e.map((x) => x.property)).toEqual(['timeZone']);
      expect(Object.values(e[0].constraints ?? {})).toContain(
        TIME_ZONE_INVALID,
      );
    }
  });

  it('password: current required, new follows the signup rules', () => {
    expect(
      props(ChangePasswordDto, {
        currentPassword: 'old',
        newPassword: 'newpass9',
      }),
    ).toEqual([]);
    expect(props(ChangePasswordDto, { newPassword: 'newpass9' })).toEqual([
      'currentPassword',
    ]);
    for (const bad of ['short1', 'nodigitshere', 'a'.repeat(20) + '1', ''])
      expect(
        props(ChangePasswordDto, { currentPassword: 'x', newPassword: bad }),
      ).toEqual(bad === 'short1' ? [] : ['newPassword']);
  });

  it('delete: password required', () => {
    expect(props(DeleteAccountDto, { password: 'x' })).toEqual([]);
    expect(props(DeleteAccountDto, {})).toEqual(['password']);
    expect(props(DeleteAccountDto, { password: '' })).toEqual(['password']);
  });
});
