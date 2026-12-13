import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-02a. password_reset_tokens: one-time email links that reset a
 * forgotten password. Only adds a table: `tokenHash` is the SHA-256 hex of
 * the 256-bit token (unique), `expiresAt` is 30 minutes after `createdAt`,
 * `usedAt` is null until the link is used. Cascades with the user, so the
 * 30-day purge removes them. The per-user hourly cap reads (user_id,
 * createdAt). IF NOT EXISTS, so a synchronize-built database is a no-op.
 * Hand-written; names match PasswordResetTokenEntity.
 */
export class PasswordResetTokens1764400000000 implements MigrationInterface {
  name = 'PasswordResetTokens1764400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "tokenHash" character(64) NOT NULL,
      "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
      "usedAt" TIMESTAMP WITH TIME ZONE NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_password_reset_token" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_password_reset_token_hash" UNIQUE ("tokenHash"),
      CONSTRAINT "FK_password_reset_token_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_password_reset_token_user_created"
         ON "password_reset_tokens" ("user_id", "createdAt")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "password_reset_tokens"`);
  }
}
