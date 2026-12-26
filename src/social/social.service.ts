import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager, Repository } from 'typeorm';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- bcrypt ships no type declarations
const bcrypt = require('bcrypt');
import { API_CONTRACT } from 'src/common/api-contract';
import { newId } from 'src/common/ids';
import { UserEntity } from 'src/user/models/user.entity';
import { UserService } from 'src/user/user.service';
import { AccountService } from 'src/user/account.service';
import { EmailVerificationService } from 'src/user/email-verification.service';
import { RESET_BCRYPT_COST } from 'src/user/password-reset-steps';
import { insertScheduled } from 'src/notifications/schedule/notification-insert';
import {
  ScheduledNotification,
  SETTINGS_LINK,
} from 'src/notifications/schedule/notification-copy';
import type { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import {
  NOTIFICATION_CREATED,
  NotificationCreatedEvent,
} from 'src/task/task-events';
import {
  authorizeUrl,
  credentialsFor,
  enabledProviders,
  fetchProfile,
  fullnameFor,
  ProviderCredentials,
  ProviderError,
  randomToken,
  redirectUriFor,
  SocialProfile,
  SocialProvider,
  usernameCandidates,
} from './social-providers';
import { SocialMode, SocialStateService } from './social-state.service';

const S = API_CONTRACT.social;
const M = S.messages;
const USERNAME_TRIES = 6;

/**
 * FEAT-04c: providers whose email we may make a new, unconfirmed account
 * with although they don't confirm it (Facebook sends no such flag). Such
 * an email still never connects to an existing account.
 */
const UNCONFIRMED_SIGNUP: ReadonlySet<SocialProvider> = new Set(['facebook']);

export type SignInOutcome = 'signedIn' | 'linked' | 'created';

export interface ConnectedItem {
  provider: string;
  email: string | null;
  connectedAt: string;
}

export function identityLinkedNotification(
  identityId: string,
  provider: SocialProvider,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'Sign-in connected',
    message: `You can now sign in with ${S.labels[provider]}.`,
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:identity-linked:${identityId}`,
    createdAt: at,
  };
}

export function identityUnlinkedNotification(
  identityId: string,
  provider: SocialProvider,
  at: Date,
): ScheduledNotification {
  return {
    type: 'info',
    title: 'Sign-in disconnected',
    message: `${S.labels[provider]} sign-in was disconnected from your account.`,
    actionTarget: SETTINGS_LINK,
    dedupeKey: `info:identity-unlinked:${identityId}`,
    createdAt: at,
  };
}

/** Postgres unique violation, with the constraint name when there is one. */
function uniqueViolation(err: unknown): string | null {
  const e = err as { code?: unknown; constraint?: unknown } | null;
  if (e?.code !== '23505') return null;
  return typeof e.constraint === 'string' ? e.constraint : '';
}

class EmailInUse extends Error {}
class IdentityTaken extends Error {}

/**
 * FEAT-04a/04d: sign in with Google or Discord (FEAT-04c: Facebook), and
 * connect or disconnect them in Settings. The provider proves a `subject`
 * (its user id); the email is used once, to match an existing account whose
 * email is confirmed (never an unconfirmed one: someone could have signed up with
 * another person's address). Logs carry the provider, the outcome and the
 * user id only; never a code, token, verifier, email or name.
 */
@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    private readonly userService: UserService,
    private readonly account: AccountService,
    private readonly states: SocialStateService,
    private readonly events: EventEmitter2,
    @Optional() private readonly verification?: EmailVerificationService,
  ) {}

  /** Overridable clock for notifications. */
  now(): Date {
    return new Date();
  }

  providers(): SocialProvider[] {
    return enabledProviders();
  }

  private creds(provider: SocialProvider): ProviderCredentials {
    const c = credentialsFor(provider);
    if (!c) throw new NotFoundException(M.unknownProvider);
    return c;
  }

  start(
    provider: SocialProvider,
    mode: SocialMode,
    userId: string | null,
    rememberMe: boolean,
    ref: string | null = null,
    campaign: string | null = null,
  ): { url: string; state: string } {
    const creds = this.creds(provider);
    const { state, verifier } = this.states.create({
      provider,
      mode,
      userId,
      rememberMe: mode === 'login' && rememberMe,
      ref: mode === 'login' ? ref : null,
      campaign: mode === 'login' ? campaign : null,
    });
    return {
      url: authorizeUrl(provider, creds, {
        state,
        verifier,
        redirectUri: redirectUriFor(provider),
      }),
      state,
    };
  }

  private async profileFor(
    provider: SocialProvider,
    code: string,
    verifier: string,
  ): Promise<SocialProfile> {
    try {
      return await fetchProfile(provider, this.creds(provider), {
        code,
        verifier,
        redirectUri: redirectUriFor(provider),
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        this.logger.warn(
          `social provider failed provider=${provider} step=${err.message}`,
        );
        throw new BadGatewayException(M.providerFailed);
      }
      throw err;
    }
  }

  /** Public callback: sign in, connect by confirmed email, or a new account. */
  async loginCallback(
    provider: SocialProvider,
    code: string,
    state: string,
    ip: string | null,
  ) {
    this.creds(provider);
    const entry = this.states.consume(state, provider, 'login');
    if (!entry) throw new BadRequestException(M.stateInvalid);
    const profile = await this.profileFor(provider, code, entry.verifier);

    let result: {
      userId: string;
      outcome: SignInOutcome;
      inserted: NotificationsEntity[];
      unconfirmed?: boolean;
    } | null = null;
    // A parallel sign-up can take the username between our check and the
    // insert: try again with new candidates.
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      try {
        result = await this.dataSource.transaction((m) =>
          this.resolveLogin(m, provider, profile, {
            ref: entry.ref ?? null,
            campaign: entry.campaign ?? null,
          }),
        );
      } catch (err) {
        if (err instanceof EmailInUse)
          throw new ConflictException(M.emailInUse);
        if (err instanceof IdentityTaken)
          throw new ConflictException(M.identityTaken);
        const c = uniqueViolation(err);
        if (c === null) throw err;
        // The identity itself raced in: the next attempt signs it in.
        if (attempt === 2) throw new ConflictException(M.stateInvalid);
      }
    }
    if (!result) throw new ConflictException(M.stateInvalid);
    this.emit(result.userId, result.inserted);
    // FEAT-04c: an account made with an email nobody confirmed gets the
    // FEAT-13 confirmation link, like a signup.
    if (result.unconfirmed) this.verification?.sendForNewAccount(result.userId);

    const entity = await this.users.findOne({
      where: { user_id: result.userId },
    });
    if (!entity) throw new UnauthorizedException('Invalid credentials');
    const session = await this.userService.startSession(
      entity,
      ip,
      entry.rememberMe,
    );
    this.logger.log(
      `social login provider=${provider} outcome=${result.outcome} user=${result.userId}`,
    );
    return {
      ...session,
      data: { ...session.data, outcome: result.outcome, provider },
    };
  }

  private async resolveLogin(
    m: EntityManager,
    provider: SocialProvider,
    p: SocialProfile,
    tags: { ref: string | null; campaign: string | null } = {
      ref: null,
      campaign: null,
    },
  ): Promise<{
    userId: string;
    outcome: SignInOutcome;
    inserted: NotificationsEntity[];
    unconfirmed?: boolean;
  }> {
    const known: { user_id: string; live: boolean }[] = await m.query(
      `SELECT ui."user_id", (u."deletedAt" IS NULL) AS "live"
         FROM "user_identities" ui
         JOIN "users" u ON u."user_id" = ui."user_id"
        WHERE ui."provider" = $1 AND ui."subject" = $2`,
      [provider, p.subject],
    );
    if (known.length > 0) {
      // A deleted account (inside its 30-day window) does not sign in.
      if (!known[0].live) throw new IdentityTaken();
      await m.query(
        `UPDATE "user_identities" SET "lastUsedAt" = now()
          WHERE "provider" = $1 AND "subject" = $2`,
        [provider, p.subject],
      );
      return { userId: known[0].user_id, outcome: 'signedIn', inserted: [] };
    }

    if (!p.email)
      throw new BadRequestException(
        UNCONFIRMED_SIGNUP.has(provider) ? M.emailMissing : M.emailUnverified,
      );
    if (!p.emailVerified && !UNCONFIRMED_SIGNUP.has(provider))
      throw new BadRequestException(M.emailUnverified);

    const sameEmail: {
      user_id: string;
      verified: boolean;
      live: boolean;
    }[] = await m.query(
      `SELECT "user_id", ("emailVerifiedAt" IS NOT NULL) AS "verified",
              ("deletedAt" IS NULL) AS "live"
         FROM "users" WHERE lower("email") = $1 FOR UPDATE`,
      [p.email],
    );
    if (sameEmail.length > 0) {
      const u = sameEmail[0];
      // An email the provider didn't confirm never connects an account.
      if (!p.emailVerified || !u.live || !u.verified) throw new EmailInUse();
      const taken: unknown[] = await m.query(
        `SELECT 1 FROM "user_identities" WHERE "user_id" = $1 AND "provider" = $2`,
        [u.user_id, provider],
      );
      // Another account of this provider is already connected to it.
      if (taken.length > 0) throw new EmailInUse();
      const inserted = await this.insertIdentity(m, u.user_id, provider, p);
      return { userId: u.user_id, outcome: 'linked', inserted };
    }

    const userId = await this.createAccount(m, p, provider, tags);
    await this.insertIdentity(m, userId, provider, p, false);
    return {
      userId,
      outcome: 'created',
      inserted: [],
      unconfirmed: !p.emailVerified,
    };
  }

  /**
   * A new account with no usable password (hasPassword false). The email is
   * confirmed when the provider confirmed it; else (FEAT-04c Facebook) it
   * starts unconfirmed.
   */
  private async createAccount(
    m: EntityManager,
    p: SocialProfile,
    provider: SocialProvider,
    tags: { ref: string | null; campaign: string | null },
  ): Promise<string> {
    const candidates = usernameCandidates(p.handle || p.name, USERNAME_TRIES);
    const used: { username: string }[] = await m.query(
      `SELECT "username" FROM "users" WHERE "username" = ANY($1)`,
      [candidates],
    );
    const taken = new Set(used.map((r) => r.username));
    const username = candidates.find((c) => !taken.has(c));
    // Every candidate taken: the unique violation path retries.
    if (!username) {
      const err = new Error('username') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    // Nobody knows this password; a reset sets a real one (hasPassword).
    const hash: string = await bcrypt.hash(randomToken(), RESET_BCRYPT_COST);
    const userId = newId('user');
    await m.query(
      `INSERT INTO "users"
         ("user_id", "fullname", "username", "email", "password", "tier",
          "role", "status", "emailVerifiedAt", "hasPassword",
          "signupMethod", "signupRef", "signupCampaign")
       VALUES ($1, $2, $3, $4, $5, 'free', 'standard', 'active',
               CASE WHEN $6::boolean THEN now() END, false, $7, $8, $9)`,
      [
        userId,
        fullnameFor(p.name, username),
        username,
        p.email,
        hash,
        p.emailVerified,
        provider,
        tags.ref,
        tags.campaign,
      ],
    );
    return userId;
  }

  private async insertIdentity(
    m: EntityManager,
    userId: string,
    provider: SocialProvider,
    p: SocialProfile,
    notify = true,
  ): Promise<NotificationsEntity[]> {
    const rows: { id: string }[] = await m.query(
      `INSERT INTO "user_identities"
         ("user_id", "provider", "subject", "email", "lastUsedAt")
       VALUES ($1, $2, $3, $4, now()) RETURNING "id"`,
      [userId, provider, p.subject, p.email],
    );
    return notify
      ? insertScheduled(m, userId, [
          identityLinkedNotification(rows[0].id, provider, this.now()),
        ])
      : [];
  }

  /** Settings callback: connect the provider account to the signed-in user. */
  async linkCallback(
    userId: string,
    provider: SocialProvider,
    code: string,
    state: string,
  ): Promise<{ provider: SocialProvider; email: string | null }> {
    this.creds(provider);
    const entry = this.states.consume(state, provider, 'link');
    if (!entry) throw new BadRequestException(M.stateInvalid);
    if (entry.userId !== userId) throw new ForbiddenException(M.wrongAccount);
    const profile = await this.profileFor(provider, code, entry.verifier);

    let inserted: NotificationsEntity[];
    try {
      inserted = await this.dataSource.transaction(async (m) => {
        await m.query(
          `SELECT 1 FROM "users" WHERE "user_id" = $1 AND "deletedAt" IS NULL FOR UPDATE`,
          [userId],
        );
        const bySubject: { user_id: string }[] = await m.query(
          `SELECT "user_id" FROM "user_identities"
            WHERE "provider" = $1 AND "subject" = $2`,
          [provider, profile.subject],
        );
        if (bySubject.length > 0) {
          if (bySubject[0].user_id !== userId) throw new IdentityTaken();
          // Already connected to this account: nothing to do.
          return [];
        }
        const mine: unknown[] = await m.query(
          `SELECT 1 FROM "user_identities" WHERE "user_id" = $1 AND "provider" = $2`,
          [userId, provider],
        );
        if (mine.length > 0)
          throw new ConflictException(M.providerAlreadyLinked);
        return this.insertIdentity(m, userId, provider, profile);
      });
    } catch (err) {
      if (err instanceof IdentityTaken)
        throw new ConflictException(M.identityTaken);
      const c = uniqueViolation(err);
      if (c === 'UQ_user_identity_subject')
        throw new ConflictException(M.identityTaken);
      if (c === 'UQ_user_identity_user_provider')
        throw new ConflictException(M.providerAlreadyLinked);
      throw err;
    }
    this.emit(userId, inserted);
    this.logger.log(`social link provider=${provider} user=${userId}`);
    return { provider, email: profile.email };
  }

  /**
   * Self-delete proved by the provider instead of a password: the provider
   * account must be the one connected to this user (same subject). The rest
   * is AccountService's self-delete (soft delete, every session and token
   * revoked, shared projects left).
   */
  async deleteCallback(
    userId: string,
    provider: SocialProvider,
    code: string,
    state: string,
  ): Promise<{ deletedAt: string; purgeAfter: string }> {
    this.creds(provider);
    const entry = this.states.consume(state, provider, 'delete');
    if (!entry) throw new BadRequestException(M.stateInvalid);
    if (entry.userId !== userId) throw new ForbiddenException(M.wrongAccount);
    const profile = await this.profileFor(provider, code, entry.verifier);
    const result = await this.account.deleteAccount(userId, async (m) => {
      const mine: unknown[] = await m.query(
        `SELECT 1 FROM "user_identities" ui
           JOIN "users" u ON u."user_id" = ui."user_id"
          WHERE ui."user_id" = $1 AND ui."provider" = $2 AND ui."subject" = $3
            AND u."deletedAt" IS NULL
          FOR UPDATE OF u`,
        [userId, provider, profile.subject],
      );
      if (mine.length === 0) throw new ForbiddenException(M.wrongIdentity);
    });
    this.logger.log(`social delete provider=${provider} user=${userId}`);
    return result;
  }

  async list(userId: string): Promise<{
    items: ConnectedItem[];
    providers: SocialProvider[];
    hasPassword: boolean;
  }> {
    const rows: { provider: string; email: string | null; createdAt: Date }[] =
      await this.dataSource.query(
        `SELECT "provider", "email", "createdAt" FROM "user_identities"
          WHERE "user_id" = $1 ORDER BY "createdAt", "provider"`,
        [userId],
      );
    const user: { hasPassword: boolean }[] = await this.dataSource.query(
      `SELECT "hasPassword" FROM "users" WHERE "user_id" = $1`,
      [userId],
    );
    return {
      items: rows.map((r) => ({
        provider: r.provider,
        email: r.email,
        connectedAt: new Date(r.createdAt).toISOString(),
      })),
      providers: this.providers(),
      hasPassword: user[0]?.hasPassword !== false,
    };
  }

  /** Idempotent; refuses the last sign-in of an account with no password. */
  async unlink(userId: string, provider: SocialProvider) {
    const inserted = await this.dataSource.transaction(async (m) => {
      const user: { hasPassword: boolean }[] = await m.query(
        `SELECT "hasPassword" FROM "users" WHERE "user_id" = $1 FOR UPDATE`,
        [userId],
      );
      const rows: { id: string; provider: string }[] = await m.query(
        `SELECT "id", "provider" FROM "user_identities" WHERE "user_id" = $1`,
        [userId],
      );
      const row = rows.find((r) => r.provider === provider);
      if (!row) return [];
      if (user[0]?.hasPassword === false && rows.length <= 1)
        throw new BadRequestException(M.lastSignIn);
      await m.query(`DELETE FROM "user_identities" WHERE "id" = $1`, [row.id]);
      return insertScheduled(m, userId, [
        identityUnlinkedNotification(row.id, provider, this.now()),
      ]);
    });
    this.emit(userId, inserted);
    if (inserted.length > 0)
      this.logger.log(`social unlink provider=${provider} user=${userId}`);
    return this.list(userId);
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
