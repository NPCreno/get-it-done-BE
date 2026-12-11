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
import {
  generateRecoveryCodes,
  hashRecoveryCode,
} from 'src/auth/recovery-code';
import { identifierKey } from 'src/auth/rate-limit/identifier-key';
import { RecoverAttemptsService } from 'src/auth/rate-limit/recover-attempts.service';
import { API_CONTRACT } from 'src/common/api-contract';
import {
  NOTIFICATION_CREATED,
  NotificationCreatedEvent,
} from 'src/task/task-events';
import { insertScheduled } from 'src/notifications/schedule/notification-insert';
import {
  ScheduledNotification,
  SETTINGS_LINK,
} from 'src/notifications/schedule/notification-copy';
import type { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import { CURRENT_PASSWORD_WRONG, updatedRows } from './account.service';
import { normalizeEmail } from './identifier';
import { CreateRecoveryCodesDto, RecoverDto } from './dto/recovery.dto';

/** API_CONTRACT.recovery.fields.status */
export interface RecoveryCodesStatus {
  total: number;
  remaining: number;
  /** ISO of the current set; null when there is none. */
  createdAt: string | null;
}

export const RECOVER_FAILED = API_CONTRACT.recovery.messages.recoverFailed;
/** "Create new codes" is suggested from this many codes left or fewer. */
export const RECOVERY_LOW = 2;

/** Thrown inside the recover transaction for every kind of failure. */
class RecoverFailed extends Error {}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function codesCreatedNotification(
  setId: string,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'New recovery codes',
    message: 'New recovery codes created. Your old codes no longer work.',
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:recovery-codes:${setId}`,
    createdAt: at,
  };
}

export function passwordRecoveredNotification(
  codeId: string,
  remaining: number,
  at: Date,
): ScheduledNotification {
  const low = remaining <= RECOVERY_LOW ? ' Create new codes in Settings.' : '';
  return {
    type: 'info',
    title: 'Password reset',
    message: `Your password was reset with a recovery code. You have ${plural(remaining, 'code', 'codes')} left.${low}`,
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:password-recovered:${codeId}`,
    createdAt: at,
  };
}

/**
 * FEAT-12a: one-time recovery codes. A signed-in user creates a set (shown
 * once); someone who forgot the password resets it with the username or
 * email, one unused code and a new password. Never log a code, its hash,
 * the identifier or the email.
 */
@Injectable()
export class RecoveryCodesService {
  private readonly logger = new Logger(RecoveryCodesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly events: EventEmitter2,
    private readonly attempts: RecoverAttemptsService,
  ) {}

  /** The clock (tests may pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  /** Counts only; never a code. A deleted user is 404 like a missing one. */
  async status(userId: string): Promise<RecoveryCodesStatus> {
    const rows: {
      total: number;
      remaining: number;
      createdAt: Date | null;
    }[] = await this.dataSource.query(
      `SELECT count(c."id")::int AS "total",
              count(c."id") FILTER (WHERE c."usedAt" IS NULL)::int AS "remaining",
              max(c."createdAt") AS "createdAt"
         FROM "users" u
         LEFT JOIN "recovery_codes" c ON c."user_id" = u."user_id"
        WHERE u."user_id" = $1 AND u."deletedAt" IS NULL
        GROUP BY u."user_id"`,
      [userId],
    );
    if (rows.length === 0) throw new NotFoundException('User not found');
    const r = rows[0];
    return {
      total: r.total,
      remaining: r.remaining,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    };
  }

  /**
   * Needs the current password (400 otherwise; the login lockout is not
   * touched). One transaction: the old set is deleted, a new one inserted,
   * and a notification added. The response is the only time codes leave
   * the server.
   */
  async create(
    userId: string,
    dto: CreateRecoveryCodesDto,
  ): Promise<{ codes: string[]; createdAt: string }> {
    const codes = generateRecoveryCodes();
    const { createdAt, inserted } = await this.dataSource.transaction(
      async (m) => {
        const rows: { password: string }[] = await m.query(
          `SELECT "password" FROM "users"
            WHERE "user_id" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
          [userId],
        );
        if (rows.length === 0) throw new NotFoundException('User not found');
        if (!(await this.matches(dto.currentPassword, rows[0].password)))
          throw new BadRequestException(CURRENT_PASSWORD_WRONG);
        await m.query(`DELETE FROM "recovery_codes" WHERE "user_id" = $1`, [
          userId,
        ]);
        const added: { id: string; createdAt: Date }[] = await m.query(
          `INSERT INTO "recovery_codes" ("user_id", "codeHash")
           SELECT $1, h FROM unnest($2::text[]) AS h
           RETURNING "id", "createdAt"`,
          [userId, codes.map((c) => hashRecoveryCode(c))],
        );
        const inserted = await insertScheduled(m, userId, [
          codesCreatedNotification(added[0].id, this.now()),
        ]);
        return { createdAt: new Date(added[0].createdAt), inserted };
      },
    );
    this.emit(userId, inserted);
    this.logger.log(`recovery codes created user=${userId}`);
    return { codes, createdAt: createdAt.toISOString() };
  }

  /**
   * Resets a forgotten password. Every failure (unknown or deleted account,
   * no codes, a wrong or used code) is the same 400 after the same work: one
   * user query, the code hash and one code query, so neither the answer nor
   * the time says whether the account exists. The per-identifier lockout
   * counts the attempt before any await (parallel guesses cannot slip past)
   * and a success clears it. One transaction: the code is used, the password
   * set, every session ended and a notification added.
   */
  async recover(dto: RecoverDto): Promise<{ remaining: number }> {
    const identifier = dto.identifier.trim();
    const isEmail = identifier.includes('@');
    const key = identifierKey(
      isEmail ? { email: identifier } : { username: identifier },
    );
    if (key) {
      this.attempts.assertNotLocked(key);
      this.attempts.recordFailure(key);
    }
    const codeHash = hashRecoveryCode(dto.code);
    let done: {
      userId: string;
      remaining: number;
      inserted: NotificationsEntity[];
    };
    try {
      done = await this.dataSource.transaction((m) =>
        this.useCode(m, identifier, isEmail, codeHash, dto.newPassword),
      );
    } catch (e) {
      if (e instanceof RecoverFailed) {
        this.logger.warn('recover failed');
        throw new BadRequestException(RECOVER_FAILED);
      }
      throw e;
    }
    if (key) this.attempts.clear(key);
    this.emit(done.userId, done.inserted);
    this.logger.log(
      `password recovered user=${done.userId} remaining=${done.remaining}`,
    );
    return { remaining: done.remaining };
  }

  private async useCode(
    m: EntityManager,
    identifier: string,
    isEmail: boolean,
    codeHash: string,
    newPassword: string,
  ) {
    const users: { user_id: string }[] = await m.query(
      isEmail
        ? `SELECT "user_id" FROM "users"
            WHERE lower("email") = $1 AND "deletedAt" IS NULL
            ORDER BY "id" LIMIT 1 FOR UPDATE`
        : `SELECT "user_id" FROM "users"
            WHERE "username" = $1 AND "deletedAt" IS NULL
            ORDER BY "id" LIMIT 1 FOR UPDATE`,
      [isEmail ? normalizeEmail(identifier) : identifier],
    );
    const userId = users[0]?.user_id ?? null;
    // Always one code query, also for an unknown account ('' matches nothing).
    const used = updatedRows<{ id: string }>(
      await m.query(
        `UPDATE "recovery_codes" SET "usedAt" = now()
          WHERE "id" = (SELECT "id" FROM "recovery_codes"
                         WHERE "user_id" = $1 AND "codeHash" = $2
                           AND "usedAt" IS NULL
                         LIMIT 1 FOR UPDATE)
          RETURNING "id"`,
        [userId ?? '', codeHash],
      ),
    );
    if (userId === null || used.length === 0) throw new RecoverFailed();

    const hash: string = await bcrypt.hash(newPassword, 12);
    await m.query(
      `UPDATE "users" SET "password" = $2, "passwordChangedAt" = now()
        WHERE "user_id" = $1`,
      [userId, hash],
    );
    await this.auth.revokeOtherSessions(m, userId, undefined);
    const left: { n: number }[] = await m.query(
      `SELECT count(*)::int AS "n" FROM "recovery_codes"
        WHERE "user_id" = $1 AND "usedAt" IS NULL`,
      [userId],
    );
    const remaining = left[0].n;
    const inserted = await insertScheduled(m, userId, [
      passwordRecoveredNotification(used[0].id, remaining, this.now()),
    ]);
    return { userId, remaining, inserted };
  }

  private async matches(password: string, hash: string): Promise<boolean> {
    try {
      return (await bcrypt.compare(password, hash)) === true;
    } catch {
      return false;
    }
  }

  /** After the commit: the SSE stream signals the new notification. */
  private emit(userId: string, inserted: NotificationsEntity[]): void {
    for (const notification of inserted)
      this.events.emit(NOTIFICATION_CREATED, {
        userId,
        notification,
      } satisfies NotificationCreatedEvent);
  }
}
