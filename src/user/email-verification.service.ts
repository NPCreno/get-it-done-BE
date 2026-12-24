import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  generateResetToken,
  hashResetToken,
  resetLink,
} from 'src/auth/reset-token';
import { API_CONTRACT } from 'src/common/api-contract';
import { MailService } from 'src/mail/mail.service';

const EV = API_CONTRACT.emailVerification;
export const VERIFY_SENT = EV.messages.sent;
export const VERIFY_ALREADY = EV.messages.alreadyVerified;
export const VERIFY_CAPPED = EV.messages.capped;
export const VERIFY_UNAVAILABLE = EV.messages.unavailable;
export const VERIFY_CONFIRM_FAILED = EV.messages.confirmFailed;
const LINK_MS = EV.linkHours * 3_600_000;
const HOUR_MS = 3_600_000;

export interface VerificationStatus {
  verified: boolean;
  emailEnabled: boolean;
}

export type ResendResult =
  | { kind: 'sent' }
  | { kind: 'alreadyVerified' }
  | { kind: 'capped'; retryAfterSeconds: number };

interface LinkOwner {
  user_id: string;
  email: string;
  fullname: string;
}

/**
 * FEAT-13a: confirm the account's email with a link (Brevo, the Letter
 * design). A link is made on signup (after the answer, so a mail problem
 * never fails a signup) and on resend (signed in). The confirm is public:
 * the link may be opened on another device. Unverified accounts are not
 * blocked; the FE shows a banner. Never log a token, its hash, the link, the
 * email address or the name.
 */
@Injectable()
export class EmailVerificationService implements OnModuleDestroy {
  private readonly logger = new Logger(EmailVerificationService.name);
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mail: MailService,
  ) {}

  /** The clock (tests may pin it with jest.spyOn). */
  now(): Date {
    return new Date();
  }

  async status(userId: string): Promise<VerificationStatus> {
    const rows: { verified: boolean }[] = await this.dataSource.query(
      `SELECT "emailVerifiedAt" IS NOT NULL AS "verified" FROM "users"
        WHERE "user_id" = $1 AND "deletedAt" IS NULL`,
      [userId],
    );
    if (rows.length === 0) throw new NotFoundException('User not found');
    return { verified: rows[0].verified, emailEnabled: this.mail.enabled() };
  }

  /**
   * After a signup: queued with setImmediate, every failure caught and
   * logged, so the signup answer never waits for or depends on Brevo. Does
   * nothing when email is off.
   */
  sendForNewAccount(userId: string): void {
    if (!this.mail.enabled()) return;
    this.queue(async () => {
      const made = await this.dataSource.transaction((m) =>
        this.makeLink(m, userId),
      );
      if (made.kind === 'made') await this.deliver(made.user, made.token);
      else this.logger.log(`verify link not made: ${made.kind}`);
    });
  }

  /**
   * Signed in. The cap is checked now (so the answer can say so); the email
   * goes after the answer.
   */
  async resend(userId: string): Promise<ResendResult> {
    if (!this.mail.enabled())
      throw new ServiceUnavailableException(VERIFY_UNAVAILABLE);
    const made = await this.dataSource.transaction((m) =>
      this.makeLink(m, userId),
    );
    switch (made.kind) {
      case 'missing':
        throw new NotFoundException('User not found');
      case 'verified':
        return { kind: 'alreadyVerified' };
      case 'capped':
        this.logger.log('verify resend: hourly cap reached');
        return { kind: 'capped', retryAfterSeconds: made.retryAfterSeconds };
      case 'made':
        this.queue(() => this.deliver(made.user, made.token));
        return { kind: 'sent' };
    }
  }

  /**
   * Public. A live, unused, unexpired link confirms the email (once), and
   * the user's other links end. A link that was already used for an
   * account that is confirmed answers alreadyVerified (a second click).
   * Every other case is the same 400.
   */
  async confirm(token: string): Promise<{ alreadyVerified: boolean }> {
    const tokenHash = hashResetToken(token);
    const result = await this.dataSource.transaction((m) =>
      this.useLink(m, tokenHash),
    );
    if (result === null) {
      this.logger.warn('verify confirm failed');
      throw new BadRequestException(VERIFY_CONFIRM_FAILED);
    }
    if (!result.alreadyVerified)
      this.logger.log(`email verified user=${result.userId}`);
    return { alreadyVerified: result.alreadyVerified };
  }

  /** Waits for queued work (tests, shutdown). */
  async settled(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.settled();
  }

  private queue(work: () => Promise<void>): void {
    const job = new Promise<void>((resolve) => {
      setImmediate(() => {
        work()
          .catch((e: unknown) =>
            this.logger.error(
              `verify email failed: ${e instanceof Error ? e.name : 'error'}`,
            ),
          )
          .finally(resolve);
      });
    });
    this.inflight.add(job);
    void job.finally(() => this.inflight.delete(job));
  }

  /**
   * One transaction, the user row locked (parallel requests cannot pass the
   * cap): a live, unconfirmed user with fewer than requestsPerHour links in
   * the last hour gets a new one, and its older unused links end now.
   */
  private async makeLink(
    m: EntityManager,
    userId: string,
  ): Promise<
    | { kind: 'missing' }
    | { kind: 'verified' }
    | { kind: 'capped'; retryAfterSeconds: number }
    | { kind: 'made'; user: LinkOwner; token: string }
  > {
    const now = this.now();
    const users: (LinkOwner & { verified: boolean })[] = await m.query(
      `SELECT "user_id", "email", "fullname",
              "emailVerifiedAt" IS NOT NULL AS "verified"
         FROM "users" WHERE "user_id" = $1 AND "deletedAt" IS NULL
        FOR UPDATE`,
      [userId],
    );
    if (users.length === 0) return { kind: 'missing' };
    const { verified, ...user } = users[0];
    if (verified) return { kind: 'verified' };
    const since = new Date(now.getTime() - HOUR_MS);
    const recent: { n: number; oldest: Date | null }[] = await m.query(
      `SELECT count(*)::int AS "n", min("createdAt") AS "oldest"
         FROM "email_verification_tokens"
        WHERE "user_id" = $1 AND "createdAt" > $2`,
      [userId, since.toISOString()],
    );
    if (recent[0].n >= EV.requestsPerHour) {
      const oldest = new Date(recent[0].oldest ?? now);
      const freeAt = oldest.getTime() + HOUR_MS;
      return {
        kind: 'capped',
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((freeAt - now.getTime()) / 1000),
        ),
      };
    }
    await this.expireOthers(m, userId, now, null);
    const token = generateResetToken();
    await m.query(
      `INSERT INTO "email_verification_tokens"
         ("user_id", "tokenHash", "expiresAt", "createdAt")
       VALUES ($1, $2, $3, $4)`,
      [
        userId,
        hashResetToken(token),
        new Date(now.getTime() + LINK_MS).toISOString(),
        now.toISOString(),
      ],
    );
    this.logger.log(`verify link created user=${userId}`);
    return { kind: 'made', user, token };
  }

  private async deliver(user: LinkOwner, token: string): Promise<void> {
    const link = resetLink(
      process.env.FRONTEND_URL || 'http://localhost:3000',
      EV.linkPath,
      token,
    );
    await this.mail.sendEmailVerification(user.email, user.fullname, link);
  }

  private async useLink(
    m: EntityManager,
    tokenHash: string,
  ): Promise<{ userId: string; alreadyVerified: boolean } | null> {
    const now = this.now();
    const rows: {
      id: string;
      user_id: string;
      used: boolean;
      live: boolean;
      verified: boolean;
    }[] = await m.query(
      `SELECT t."id", t."user_id",
              t."usedAt" IS NOT NULL AS "used",
              t."expiresAt" > $2 AS "live",
              u."emailVerifiedAt" IS NOT NULL AS "verified"
         FROM "email_verification_tokens" t
         JOIN "users" u ON u."user_id" = t."user_id" AND u."deletedAt" IS NULL
        WHERE t."tokenHash" = $1
        FOR UPDATE`,
      [tokenHash, now.toISOString()],
    );
    if (rows.length === 0) return null;
    const row = rows[0];
    if (row.used)
      return row.verified
        ? { userId: row.user_id, alreadyVerified: true }
        : null;
    if (!row.live) return null;
    await m.query(
      `UPDATE "email_verification_tokens" SET "usedAt" = $2 WHERE "id" = $1`,
      [row.id, now.toISOString()],
    );
    await this.expireOthers(m, row.user_id, now, row.id);
    await m.query(
      `UPDATE "users" SET "emailVerifiedAt" = $2
        WHERE "user_id" = $1 AND "emailVerifiedAt" IS NULL`,
      [row.user_id, now.toISOString()],
    );
    return { userId: row.user_id, alreadyVerified: row.verified };
  }

  /** Unused, unexpired links of the user (but `keep`) expire now. */
  private async expireOthers(
    m: EntityManager,
    userId: string,
    now: Date,
    keep: string | null,
  ): Promise<void> {
    await m.query(
      `UPDATE "email_verification_tokens" SET "expiresAt" = $2
        WHERE "user_id" = $1 AND "usedAt" IS NULL AND "expiresAt" > $2
          AND ($3::uuid IS NULL OR "id" <> $3)`,
      [userId, now.toISOString(), keep],
    );
  }
}
