import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, IsNull, LessThan, Not, Repository } from 'typeorm';
import { AuthTokenEntity } from './models/auth.entity';

/** FEAT-02a: reset links are deleted this long after they expired. */
export const RESET_TOKEN_KEEP_DAYS = 7;

@Injectable()
export class AuthMaintenanceService {
  private readonly logger = new Logger(AuthMaintenanceService.name);

  constructor(
    @InjectRepository(AuthTokenEntity)
    private readonly repo: Repository<AuthTokenEntity>,
    private readonly config: ConfigService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Drops replay ciphertext past the grace window, deletes long-expired
   * refresh rows, and (FEAT-02a) deletes password-reset links that expired
   * more than RESET_TOKEN_KEEP_DAYS ago.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanup(): Promise<void> {
    try {
      const graceSec =
        Number(this.config.get('REFRESH_REUSE_GRACE_SECONDS') ?? 30) || 30;
      await this.repo.update(
        {
          replay_ciphertext: Not(IsNull()),
          revoked_at: LessThan(new Date(Date.now() - graceSec * 1000)),
        },
        { replay_ciphertext: null },
      );
      const res = await this.repo.delete({
        expires_at: LessThan(new Date(Date.now() - 24 * 60 * 60 * 1000)),
      });
      if (res.affected)
        this.logger.log(`Deleted ${res.affected} expired auth token rows`);
    } catch (error: any) {
      this.logger.warn(`Auth token cleanup failed: ${error?.message}`);
    }
    try {
      const removed = await this.cleanupResetTokens();
      if (removed) this.logger.log(`Deleted ${removed} expired reset links`);
    } catch (error: any) {
      this.logger.warn(`Reset link cleanup failed: ${error?.message}`);
    }
    try {
      const removed = await this.cleanupVerificationTokens();
      if (removed)
        this.logger.log(`Deleted ${removed} expired verification links`);
    } catch (error: any) {
      this.logger.warn(`Verification link cleanup failed: ${error?.message}`);
    }
  }

  /** Returns how many rows were deleted. `now` is injectable for tests. */
  async cleanupResetTokens(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RESET_TOKEN_KEEP_DAYS * 86_400_000);
    const [, affected]: [unknown, number] = await this.dataSource.query(
      `DELETE FROM "password_reset_tokens" WHERE "expiresAt" < $1`,
      [cutoff.toISOString()],
    );
    return affected;
  }

  /**
   * FEAT-13a: email-confirmation links that expired more than
   * RESET_TOKEN_KEEP_DAYS ago. Returns how many rows were deleted.
   */
  async cleanupVerificationTokens(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RESET_TOKEN_KEEP_DAYS * 86_400_000);
    const [, affected]: [unknown, number] = await this.dataSource.query(
      `DELETE FROM "email_verification_tokens" WHERE "expiresAt" < $1`,
      [cutoff.toISOString()],
    );
    return affected ?? 0;
  }
}
