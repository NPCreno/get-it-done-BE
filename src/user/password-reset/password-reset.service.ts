import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- bcrypt ships no type declarations
const bcrypt = require('bcrypt');
import { AuthService } from 'src/auth/auth.service';
import { LoginAttemptsService } from 'src/auth/rate-limit/login-attempts.service';
import { identifierKey } from 'src/auth/rate-limit/identifier-key';
import { Mailer, MailMessage, MailSendError } from 'src/mail/mailer';
import { isEmailLike, normalizeEmail } from '../identifier';
import {
  passwordChangedEmail,
  resetPasswordEmail,
} from './password-reset.emails';
import {
  generateResetToken,
  parseResetToken,
  RESET_EMAILS_PER_HOUR,
  RESET_TTL_MINUTES,
  resetLink,
  secretMatches,
} from './reset-token';

/** One message for every bad link: unknown, malformed, used, replaced or expired. */
export const RESET_LINK_INVALID =
  'This reset link is invalid or has expired. Request a new one.';

interface ResetRow {
  id: string;
  user_id: string;
  secret_hash: string;
  used: boolean;
  live: boolean;
  email: string;
  username: string;
  fullname: string;
  timeZone: string | null;
}

/**
 * FEAT-01a self-service password reset.
 *
 * `requestReset` answers the same way whether or not the email has an account:
 * the controller returns a fixed 202 and the email is sent in the background,
 * so the response time does not depend on Brevo either. A new link replaces
 * the older unused ones; more than RESET_EMAILS_PER_HOUR requests for one
 * account in an hour send nothing.
 *
 * `reset` takes a link once: sets the password (bcrypt, cost 12) and
 * passwordChangedAt, ends every login session, clears the login lockout for
 * the account and sends a "password changed" email. Personal access tokens and
 * OAuth grants are separate credentials and stay.
 *
 * Never log an email address, token, hash or link; user ids and prefixes are fine.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger('password-reset');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly attempts: LoginAttemptsService,
    private readonly mailer: Mailer,
  ) {}

  private frontendUrl(): string {
    return process.env.FRONTEND_URL || 'http://localhost:3000';
  }

  async requestReset(rawEmail: string): Promise<void> {
    if (!isEmailLike(rawEmail)) return;
    const email = normalizeEmail(rawEmail);
    const issued = await this.dataSource.transaction(async (m) => {
      const users: { user_id: string; fullname: string; email: string }[] =
        await m.query(
          `SELECT "user_id", "fullname", "email" FROM "users"
            WHERE "email" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
          [email],
        );
      if (users.length === 0) return null;
      const user = users[0];
      const [{ n }]: { n: number }[] = await m.query(
        `SELECT count(*)::int AS n FROM "password_reset_tokens"
          WHERE "user_id" = $1 AND "created_at" > now() - interval '1 hour'`,
        [user.user_id],
      );
      if (n >= RESET_EMAILS_PER_HOUR) {
        this.logger.log(`reset capped user=${user.user_id}`);
        return null;
      }
      await m.query(
        `UPDATE "password_reset_tokens" SET "used_at" = now()
          WHERE "user_id" = $1 AND "used_at" IS NULL`,
        [user.user_id],
      );
      const t = generateResetToken();
      await m.query(
        `INSERT INTO "password_reset_tokens"
           ("id", "user_id", "prefix", "secret_hash", "expires_at")
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
        [randomUUID(), user.user_id, t.prefix, t.secretHash, RESET_TTL_MINUTES],
      );
      this.logger.log(
        `reset link issued user=${user.user_id} prefix=${t.prefix}`,
      );
      return { user, token: t.token };
    });
    if (issued) {
      this.deliver(
        resetPasswordEmail(
          issued.user.email,
          issued.user.fullname,
          resetLink(this.frontendUrl(), issued.token),
        ),
        'reset',
      );
    }
  }

  async reset(
    token: string,
    newPassword: string,
  ): Promise<{ passwordChangedAt: string }> {
    const parsed = parseResetToken(token);
    if (!parsed) throw new BadRequestException(RESET_LINK_INVALID);
    const done = await this.dataSource.transaction(async (m) => {
      const rows: ResetRow[] = await m.query(
        `SELECT t."id", t."user_id", t."secret_hash",
                t."used_at" IS NOT NULL AS used, t."expires_at" > now() AS live,
                u."email", u."username", u."fullname", u."timeZone"
           FROM "password_reset_tokens" t
           JOIN "users" u ON u."user_id" = t."user_id" AND u."deletedAt" IS NULL
          WHERE t."prefix" = $1
          FOR UPDATE OF t, u`,
        [parsed.prefix],
      );
      const row = rows[0];
      if (
        !row ||
        !secretMatches(parsed.secret, row.secret_hash) ||
        row.used ||
        !row.live
      ) {
        throw new BadRequestException(RESET_LINK_INVALID);
      }
      const hash: string = await bcrypt.hash(newPassword, 12);
      const updated: [{ passwordChangedAt: Date }[], number] = await m.query(
        `UPDATE "users" SET "password" = $2, "passwordChangedAt" = now()
          WHERE "user_id" = $1 RETURNING "passwordChangedAt"`,
        [row.user_id, hash],
      );
      await m.query(
        `UPDATE "password_reset_tokens" SET "used_at" = now()
          WHERE "user_id" = $1 AND "used_at" IS NULL`,
        [row.user_id],
      );
      const ended = await this.auth.revokeOtherSessions(
        m,
        row.user_id,
        undefined,
      );
      const rowsOut = Array.isArray(updated[0])
        ? updated[0]
        : (updated as unknown as { passwordChangedAt: Date }[]);
      return { row, ended, changedAt: new Date(rowsOut[0].passwordChangedAt) };
    });

    for (const key of [
      identifierKey({ email: done.row.email }),
      identifierKey({ username: done.row.username }),
    ]) {
      if (key) this.attempts.clear(key);
    }
    this.logger.log(
      `password reset user=${done.row.user_id} sessions=${done.ended}`,
    );
    this.deliver(
      passwordChangedEmail(
        done.row.email,
        done.row.fullname,
        done.changedAt,
        done.row.timeZone,
        this.frontendUrl(),
      ),
      'changed',
    );
    return { passwordChangedAt: done.changedAt.toISOString() };
  }

  /** Background send: the caller's answer never waits for, or depends on, the provider. */
  private deliver(message: MailMessage, kind: 'reset' | 'changed'): void {
    this.mailer.send(message).catch((e: unknown) => {
      const why =
        e instanceof MailSendError
          ? `${e.reason}${e.status ? ` ${e.status}` : ''}`
          : 'error';
      this.logger.warn(`${kind} email not sent (${why})`);
    });
  }

  /** Hourly: links expired more than a day ago are deleted. */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanup(): Promise<void> {
    try {
      const [, affected]: [unknown, number] = await this.dataSource.query(
        `DELETE FROM "password_reset_tokens"
          WHERE "expires_at" < now() - interval '1 day'`,
      );
      if (affected) this.logger.log(`deleted ${affected} expired reset links`);
    } catch (error: unknown) {
      this.logger.warn(
        `reset link cleanup failed: ${error instanceof Error ? error.message : 'error'}`,
      );
    }
  }
}
