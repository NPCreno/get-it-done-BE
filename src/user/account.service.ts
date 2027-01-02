import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- bcrypt ships no type declarations
const bcrypt = require('bcrypt');
import { AuthService } from 'src/auth/auth.service';
import { TASKS_CHANGED, TasksChangedEvent } from 'src/task/task-events';
import { lockBoards } from 'src/task/board-lock';
import {
  NOTIFICATION_CREATED,
  NotificationCreatedEvent,
} from 'src/task/task-events';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  MONTH_REVIEW_SEEN_FUTURE,
  UpdatePreferencesDto,
} from './dto/account.dto';
import type { Shortcuts } from './shortcuts';
import { localDate } from 'src/common/local-time';
import {
  dedupeKeys,
  remindersOnNotification,
} from 'src/notifications/schedule/notification-copy';
import { insertScheduled } from 'src/notifications/schedule/notification-insert';
import {
  scheduleClock,
  userZone,
} from 'src/notifications/schedule/notification-clock';

/** API_CONTRACT.account.fields.preferences */
export interface PreferencesDto {
  notifyTaskReminders: boolean;
  notifyFocusFinished: boolean;
  notifyDailySummary: boolean;
  notifyWeeklyRecap: boolean;
  /** IANA name; null = never set (the server uses UTC). */
  timeZone: string | null;
  /** ISO; null = never changed through the change-password form. */
  passwordChangedAt: string | null;
  createdAt: string;
  /** RD-5a: YYYY-MM the month review was last seen; null = never. */
  monthReviewSeen: string | null;
  /** FEAT-16e: API_CONTRACT.dashboardModes; null = legacy. */
  dashboardMode: string | null;
  /** FEAT-34; null = all defaults. */
  shortcuts: Shortcuts | null;
}

interface PrefRow {
  notifyTaskReminders: boolean;
  notifyFocusFinished: boolean;
  notifyDailySummary: boolean;
  notifyWeeklyRecap: boolean;
  timeZone: string | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
  monthReviewSeen: string | null;
  dashboardMode: string | null;
  shortcuts: Shortcuts | null;
}

export const CURRENT_PASSWORD_WRONG = "Your current password isn't right.";
export const PASSWORD_WRONG = "That password isn't right.";
/** Self-deleted accounts are removed for good after this many days. */
export const PURGE_AFTER_DAYS = 30;

const PREF_COLUMNS = `"notifyTaskReminders", "notifyFocusFinished", "notifyDailySummary",
  "notifyWeeklyRecap", "timeZone", "passwordChangedAt", "createdAt", "monthReviewSeen",
  "dashboardMode", "shortcuts"`;

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

const toDto = (r: PrefRow): PreferencesDto => ({
  notifyTaskReminders: r.notifyTaskReminders,
  notifyFocusFinished: r.notifyFocusFinished,
  notifyDailySummary: r.notifyDailySummary,
  notifyWeeklyRecap: r.notifyWeeklyRecap,
  timeZone: r.timeZone,
  passwordChangedAt: iso(r.passwordChangedAt),
  createdAt: new Date(r.createdAt).toISOString(),
  monthReviewSeen: r.monthReviewSeen,
  dashboardMode: r.dashboardMode,
  shortcuts: r.shortcuts,
});

/** First rows of an UPDATE ... RETURNING (pg: [rows, affected]). */
export function updatedRows<T>(result: unknown): T[] {
  const r = result as unknown[];
  return (Array.isArray(r[0]) ? r[0] : r) as T[];
}

/**
 * R4a: the signed-in user's own account (`/api/users/me/...`): notification
 * preferences, password change, self-delete. The user is always the token's
 * `sub`; a soft-deleted user is a 404 like a missing one.
 */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly events: EventEmitter2,
  ) {}

  /** The clock (int tests pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  async getPreferences(userId: string): Promise<PreferencesDto> {
    const rows: PrefRow[] = await this.dataSource.query(
      `SELECT ${PREF_COLUMNS} FROM "users"
        WHERE "user_id" = $1 AND "deletedAt" IS NULL`,
      [userId],
    );
    if (rows.length === 0) throw new NotFoundException('User not found');
    return toDto(rows[0]);
  }

  /**
   * Only the fields sent change. A preference, not an identity change: no
   * six-month rule and identityChangedAt stays. Reminders going from off to
   * on add "Reminders are on" (deduped).
   */
  async updatePreferences(
    userId: string,
    dto: UpdatePreferencesDto,
    now = this.now(),
  ): Promise<PreferencesDto> {
    const sets: string[] = [];
    const params: unknown[] = [userId];
    const set = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`"${column}" = $${params.length}`);
    };
    if (dto.notifyTaskReminders !== undefined)
      set('notifyTaskReminders', dto.notifyTaskReminders);
    if (dto.notifyFocusFinished !== undefined)
      set('notifyFocusFinished', dto.notifyFocusFinished);
    if (dto.notifyDailySummary !== undefined)
      set('notifyDailySummary', dto.notifyDailySummary);
    if (dto.notifyWeeklyRecap !== undefined)
      set('notifyWeeklyRecap', dto.notifyWeeklyRecap);
    if (dto.timeZone !== undefined) set('timeZone', dto.timeZone);
    if (dto.monthReviewSeen !== undefined)
      set('monthReviewSeen', dto.monthReviewSeen);
    if (dto.dashboardMode !== undefined)
      set('dashboardMode', dto.dashboardMode);
    if (dto.shortcuts !== undefined)
      set('shortcuts', dto.shortcuts && JSON.stringify(dto.shortcuts));

    const result = await this.dataSource.transaction(async (m) => {
      // Lock the row: the old switch value decides the "Reminders are on" row.
      const before: PrefRow[] = await m.query(
        `SELECT ${PREF_COLUMNS} FROM "users"
          WHERE "user_id" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
        [userId],
      );
      if (before.length === 0) throw new NotFoundException('User not found');
      if (sets.length === 0) return { row: before[0], inserted: [] };
      // RD-5a: not after the current month in the user's zone (the one this
      // body sets, else the stored one).
      if (typeof dto.monthReviewSeen === 'string') {
        const zone = userZone(
          dto.timeZone !== undefined ? dto.timeZone : before[0].timeZone,
        );
        if (dto.monthReviewSeen > localDate(now, zone).slice(0, 7))
          throw new BadRequestException(MONTH_REVIEW_SEEN_FUTURE);
      }
      const after = updatedRows<PrefRow>(
        await m.query(
          `UPDATE "users" SET ${sets.join(', ')}
            WHERE "user_id" = $1 RETURNING ${PREF_COLUMNS}`,
          params,
        ),
      )[0];
      const switchedOn =
        !before[0].notifyTaskReminders && after.notifyTaskReminders;
      const inserted = switchedOn
        ? await this.remindersOn(m, userId, after.timeZone, now)
        : [];
      return { row: after, inserted };
    });
    for (const notification of result.inserted)
      this.events.emit(NOTIFICATION_CREATED, {
        userId,
        notification,
      } satisfies NotificationCreatedEvent);
    return toDto(result.row);
  }

  /** The first time: `info:reminders-on`; after that, once a local day. */
  private async remindersOn(
    m: EntityManager,
    userId: string,
    tz: string | null,
    now: Date,
  ) {
    const first = await insertScheduled(m, userId, [
      remindersOnNotification(dedupeKeys.remindersOn, now),
    ]);
    if (first.length > 0) return first;
    const today = scheduleClock(now, userZone(tz)).today.date;
    return insertScheduled(m, userId, [
      remindersOnNotification(dedupeKeys.remindersOnAgain(today), now),
    ]);
  }

  /** The stored hash of a live user, or 404. */
  private async passwordHash(
    m: EntityManager,
    userId: string,
  ): Promise<string> {
    const rows: { password: string }[] = await m.query(
      `SELECT "password" FROM "users"
        WHERE "user_id" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
      [userId],
    );
    if (rows.length === 0) throw new NotFoundException('User not found');
    return rows[0].password;
  }

  private async matches(password: string, hash: string): Promise<boolean> {
    try {
      return (await bcrypt.compare(password, hash)) === true;
    } catch {
      return false;
    }
  }

  /**
   * Needs the current password (400 otherwise; the login lockout counters are
   * not touched). Not an identity change: no six-month rule. Sets
   * passwordChangedAt and ends every other login session; the caller's own
   * (the access token's `family`) stays. A token without a family (issued
   * before R4a) keeps no session.
   */
  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    keepFamilyId: string | undefined,
  ): Promise<{ passwordChangedAt: string; otherSessionsEnded: number }> {
    return this.dataSource.transaction(async (m) => {
      const hash = await this.passwordHash(m, userId);
      if (!(await this.matches(dto.currentPassword, hash)))
        throw new BadRequestException(CURRENT_PASSWORD_WRONG);
      const newHash: string = await bcrypt.hash(dto.newPassword, 12);
      const rows = updatedRows<{ passwordChangedAt: Date }>(
        await m.query(
          `UPDATE "users" SET "password" = $2, "passwordChangedAt" = now()
            WHERE "user_id" = $1 RETURNING "passwordChangedAt"`,
          [userId, newHash],
        ),
      );
      const ended = await this.auth.revokeOtherSessions(
        m,
        userId,
        keepFamilyId,
      );
      this.logger.log(`password changed user=${userId} sessions=${ended}`);
      return {
        passwordChangedAt: new Date(rows[0].passwordChangedAt).toISOString(),
        otherSessionsEnded: ended,
      };
    });
  }

  /**
   * Self-delete (needs the password, 400 otherwise). One transaction: the
   * user is soft-deleted (login fails from now on), every refresh token,
   * personal access token and OAuth grant is revoked, and the user leaves
   * every project shared with them (their tasks there go to the owner, as
   * when an owner removes a member). The purge removes the account and,
   * through the cascades, everything it owns after PURGE_AFTER_DAYS.
   */
  async deleteSelf(
    userId: string,
    dto: DeleteAccountDto,
  ): Promise<{ deletedAt: string; purgeAfter: string }> {
    return this.deleteAccount(userId, async (m) => {
      const hash = await this.passwordHash(m, userId);
      if (!(await this.matches(dto.password, hash)))
        throw new BadRequestException(PASSWORD_WRONG);
    });
  }

  /**
   * FEAT-04a: the same self-delete for an account the caller has just
   * proved with an outside sign-in (Google, Discord) instead of a password.
   * `verify` runs inside the transaction first and throws to refuse.
   */
  async deleteAccount(
    userId: string,
    verify: (m: EntityManager) => Promise<void>,
  ): Promise<{ deletedAt: string; purgeAfter: string }> {
    const { deletedAt, left } = await this.dataSource.transaction(async (m) => {
      await verify(m);

      const deleted = updatedRows<{ deletedAt: Date }>(
        await m.query(
          `UPDATE "users" SET "deletedAt" = now()
            WHERE "user_id" = $1 RETURNING "deletedAt"`,
          [userId],
        ),
      );
      await m.query(
        `UPDATE "auth_token_entity" SET "is_revoked" = true, "revoked_at" = now()
          WHERE "user_id" = $1 AND "is_revoked" = false`,
        [userId],
      );
      await m.query(
        `UPDATE "personal_access_tokens" SET "revoked_at" = now()
          WHERE "user_id" = $1 AND "revoked_at" IS NULL`,
        [userId],
      );
      await m.query(
        `UPDATE "oauth_tokens" SET "revoked_at" = now()
          WHERE "revoked_at" IS NULL AND "grant_id" IN
            (SELECT "id" FROM "oauth_grants" WHERE "user_id" = $1)`,
        [userId],
      );
      await m.query(
        `UPDATE "oauth_grants" SET "revoked_at" = now()
          WHERE "user_id" = $1 AND "revoked_at" IS NULL`,
        [userId],
      );
      // Leave every shared project: tasks they were responsible for go to
      // the owner (ChatMembersService.remove does the same for one project).
      // Board locks first, before any task row (board-lock.ts).
      const shared: { project_id: string }[] = await m.query(
        `SELECT "project_id" FROM "project_members" WHERE "user_id" = $1`,
        [userId],
      );
      await lockBoards(
        m,
        shared.map((r) => r.project_id),
      );
      await m.query(
        `UPDATE "task_instance_entity" t
            SET "assignee_id" = p."user_id", "updatedAt" = CURRENT_TIMESTAMP
           FROM "project_members" pm
           JOIN "project_entity" p ON p."project_id" = pm."project_id"
          WHERE pm."user_id" = $1 AND t."project_id" = pm."project_id"
            AND COALESCE(t."assignee_id", t."user_id") = $1
            AND t."deletedAt" IS NULL`,
        [userId],
      );
      await m.query(
        `DELETE FROM "chat_reads" WHERE "user_id" = $1 AND "project_id" IN
           (SELECT "project_id" FROM "project_members" WHERE "user_id" = $1)`,
        [userId],
      );
      const leftRows: { project_id: string }[] = updatedRows(
        await m.query(
          `DELETE FROM "project_members" WHERE "user_id" = $1
           RETURNING "project_id"`,
          [userId],
        ),
      );
      return {
        deletedAt: new Date(deleted[0].deletedAt),
        left: leftRows.map((r) => r.project_id),
      };
    });
    // After the commit: the projects they left refetch their tasks.
    for (const projectId of left)
      this.events.emit(TASKS_CHANGED, {
        projectId,
        actorId: userId,
      } satisfies TasksChangedEvent);
    this.logger.log(`account deleted user=${userId} left=${left.length}`);
    const purgeAfter = new Date(
      deletedAt.getTime() + PURGE_AFTER_DAYS * 86_400_000,
    );
    return {
      deletedAt: deletedAt.toISOString(),
      purgeAfter: purgeAfter.toISOString(),
    };
  }
}
