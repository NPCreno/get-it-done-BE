import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-13a. users."emailVerifiedAt" (nullable timestamptz) and
 * email_verification_tokens: one-time links that confirm the account's
 * email, shaped like password_reset_tokens (SHA-256 of a 256-bit token,
 * unique; FK CASCADE; (user_id, createdAt) for the hourly cap). Adding a
 * nullable column takes no table rewrite and changes no row: every account,
 * existing ones included, starts unconfirmed (Rence, Dec 24); nothing is
 * blocked by it. IF NOT EXISTS, so a synchronize-built database is a no-op.
 * down() drops the table and the column. Hand-written; names match the
 * entities.
 */
export class EmailVerification1764700000000 implements MigrationInterface {
  name = 'EmailVerification1764700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMP WITH TIME ZONE NULL`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS "email_verification_tokens" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "tokenHash" character(64) NOT NULL,
      "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
      "usedAt" TIMESTAMP WITH TIME ZONE NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_email_verification_token" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_email_verification_token_hash" UNIQUE ("tokenHash"),
      CONSTRAINT "FK_email_verification_token_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_email_verification_token_user_created"
         ON "email_verification_tokens" ("user_id", "createdAt")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "email_verification_tokens"`);
    await q.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "emailVerifiedAt"`,
    );
  }
}
