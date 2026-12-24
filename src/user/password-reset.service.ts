import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import { AuthService } from 'src/auth/auth.service';
import {
  generateResetToken,
  hashResetToken,
  resetLink,
} from 'src/auth/reset-token';
import { API_CONTRACT } from 'src/common/api-contract';
import { MailService } from 'src/mail/mail.service';
import {
  NOTIFICATION_CREATED,
  NotificationCreatedEvent,
} from 'src/task/task-events';
import {
  ScheduledNotification,
  SETTINGS_LINK,
} from 'src/notifications/schedule/notification-copy';
import type { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import { normalizeEmail } from './identifier';
import { applyPasswordReset } from './password-reset-steps';
import { insertScheduled } from 'src/notifications/schedule/notification-insert';

const PR = API_CONTRACT.passwordReset;
export const RESET_REQUESTED = PR.messages.requested;
export const RESET_UNAVAILABLE = PR.messages.unavailable;
export const RESET_CONFIRM_FAILED = PR.messages.confirmFailed;
const LINK_MS = PR.linkMinutes * 60_000;
const HOUR_MS = 3_600_000;

/** Thrown inside the confirm transaction for every kind of failure. */
class ConfirmFailed extends Error {}

export function passwordResetByEmailNotification(
  tokenId: string,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'Password reset',
    message: 'Your password was reset with an email link.',
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:password-reset-email:${tokenId}`,
    createdAt: at,
  };
}

/**
 * FEAT-04c: the email reset link was used on an account whose email nobody
 * had confirmed, so its outside sign-ins (Google, Discord, Facebook) were
 * disconnected: the inbox owner takes the account back.
 */
export function signInsDisconnectedNotification(
  tokenId: string,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'Sign-ins disconnected',
    message:
      'Your password was reset with an email link, so the sign-in options connected to your account were disconnected. You can connect them again in Settings.',
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:signins-disconnected:${tokenId}`,
    createdAt: at,
  };
}

/**
 * FEAT-02a: password reset by an email link (Brevo). The request answers
 * before any lookup: the work (user lookup, the hourly cap, the new link,
 * the email) runs after the response, so neither the answer nor the time
 * says whether the account exists. The confirm uses the link once, sets the
 * password and ends every session, sharing those steps with FEAT-12a's
 * recover (applyPasswordReset). Never log a token, its hash, the link, the
 * email address or the name.
 */
@Injectable()
export class PasswordResetService implements OnModuleDestroy {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly events: EventEmitter2,
  ) {}

  /** The clock (tests may pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  emailEnabled(): boolean {
    return this.mail.enabled();
  }

  /**
   * Always resolves (the 202); 503 only when email is off. The work is
   * queued with setImmediate and its failure is caught and logged.
   */
  request(email: string): void {
    if (!this.emailEnabled())
      throw new ServiceUnavailableException(RESET_UNAVAILABLE);
    const normalized = normalizeEmail(email);
    const job = new Promise<void>((resolve) => {
      setImmediate(() => {
        this.process(normalized)
          .catch((e: unknown) =>
            this.logger.error(
              `reset request failed: ${e instanceof Error ? e.name : 'error'}`,
            ),
          )
          .finally(resolve);
      });
    });
    this.inflight.add(job);
    void job.finally(() => this.inflight.delete(job));
  }

  /** Waits for queued requests (tests, shutdown). */
  async settled(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.settled();
  }

  /**
   * One transaction (the user row is locked, so parallel requests cannot
   * pass the cap): a live user with fewer than requestsPerHour links made
   * in the last hour gets a new one, and every older unused link expires
   * now. Then the email, after the commit.
   */
  private async process(email: string): Promise<void> {
    const now = this.now();
    const token = generateResetToken();
    const made = await this.dataSource.transaction(async (m) => {
      const users: { user_id: string; email: string; fullname: string }[] =
        await m.query(
          `SELECT "user_id", "email", "fullname" FROM "users"
            WHERE lower("email") = $1 AND "deletedAt" IS NULL
            ORDER BY "id" LIMIT 1 FOR UPDATE`,
          [email],
        );
      if (users.length === 0) return null;
      const user = users[0];
      const recent: { n: number }[] = await m.query(
        `SELECT count(*)::int AS "n" FROM "password_reset_tokens"
          WHERE "user_id" = $1 AND "createdAt" > $2`,
        [user.user_id, new Date(now.getTime() - HOUR_MS).toISOString()],
      );
      if (recent[0].n >= PR.requestsPerHour) return 'capped' as const;
      await this.expireOthers(m, user.user_id, now, null);
      await m.query(
        `INSERT INTO "password_reset_tokens"
           ("user_id", "tokenHash", "expiresAt", "createdAt")
         VALUES ($1, $2, $3, $4)`,
        [
          user.user_id,
          hashResetToken(token),
          new Date(now.getTime() + LINK_MS).toISOString(),
          now.toISOString(),
        ],
      );
      return user;
    });
    if (made === null) {
      this.logger.log('reset requested: no live account');
      return;
    }
    if (made === 'capped') {
      this.logger.log('reset requested: hourly cap reached');
      return;
    }
    this.logger.log(`reset link created user=${made.user_id}`);
    const link = resetLink(
      process.env.FRONTEND_URL || 'http://localhost:3000',
      PR.linkPath,
      token,
    );
    await this.mail.sendPasswordReset(made.email, made.fullname, link);
  }

  /**
   * Every failure (unknown, used, expired or replaced link, deleted user)
   * is the same 400. One transaction: the link row and the user row are
   * locked, the link is used, the user's other links expire, then the
   * shared reset steps run.
   */
  async confirm(token: string, newPassword: string): Promise<void> {
    const tokenHash = hashResetToken(token);
    let done: { userId: string; inserted: NotificationsEntity[] };
    try {
      done = await this.dataSource.transaction((m) =>
        this.useLink(m, tokenHash, newPassword),
      );
    } catch (e) {
      if (e instanceof ConfirmFailed) {
        this.logger.warn('reset confirm failed');
        throw new BadRequestException(RESET_CONFIRM_FAILED);
      }
      throw e;
    }
    this.emit(done.userId, done.inserted);
    this.logger.log(`password reset by email user=${done.userId}`);
  }

  private async useLink(
    m: EntityManager,
    tokenHash: string,
    newPassword: string,
  ) {
    const now = this.now();
    const rows: { id: string; user_id: string }[] = await m.query(
      `SELECT t."id", t."user_id"
         FROM "password_reset_tokens" t
         JOIN "users" u ON u."user_id" = t."user_id" AND u."deletedAt" IS NULL
        WHERE t."tokenHash" = $1 AND t."usedAt" IS NULL AND t."expiresAt" > $2
        FOR UPDATE`,
      [tokenHash, now.toISOString()],
    );
    if (rows.length === 0) throw new ConfirmFailed();
    const { id, user_id: userId } = rows[0];
    await m.query(
      `UPDATE "password_reset_tokens" SET "usedAt" = $2 WHERE "id" = $1`,
      [id, now.toISOString()],
    );
    await this.expireOthers(m, userId, now, id);
    const inserted = await applyPasswordReset(
      m,
      this.auth,
      userId,
      newPassword,
      passwordResetByEmailNotification(id, now),
    );
    // FEAT-04c: on an account whose email was never confirmed, an outside
    // sign-in may belong to someone who used this address without owning
    // it. The link proves the inbox, so those sign-ins are disconnected.
    const cut: unknown[] = await m.query(
      `DELETE FROM "user_identities" ui
        USING "users" u
        WHERE u."user_id" = ui."user_id" AND ui."user_id" = $1
          AND u."emailVerifiedAt" IS NULL
        RETURNING ui."id"`,
      [userId],
    );
    if (cut.length > 0)
      inserted.push(
        ...(await insertScheduled(m, userId, [
          signInsDisconnectedNotification(id, now),
        ])),
      );
    return { userId, inserted };
  }

  /**
   * Older links stop working: unused, unexpired links of the user (but
   * `keep`) expire now. The rows stay until the clean-up, so the hourly cap
   * still counts them.
   */
  private async expireOthers(
    m: EntityManager,
    userId: string,
    now: Date,
    keep: string | null,
  ): Promise<void> {
    await m.query(
      `UPDATE "password_reset_tokens" SET "expiresAt" = $2
        WHERE "user_id" = $1 AND "usedAt" IS NULL AND "expiresAt" > $2
          AND ($3::uuid IS NULL OR "id" <> $3)`,
      [userId, now.toISOString(), keep],
    );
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
