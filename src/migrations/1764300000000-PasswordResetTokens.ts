import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Password reset links (FEAT-01a). Only adds a table. The secret is stored as
 * sha256 hex; the 10-character prefix is the lookup key. Cascades with the
 * user. Names match PasswordResetTokenEntity.
 */
export class PasswordResetTokens1764300000000 implements MigrationInterface {
  name = 'PasswordResetTokens1764300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "password_reset_tokens" (
      "id" uuid NOT NULL,
      "user_id" varchar NOT NULL,
      "prefix" varchar(16) NOT NULL,
      "secret_hash" char(64) NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "expires_at" timestamptz NOT NULL,
      "used_at" timestamptz NULL,
      CONSTRAINT "PK_prt" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_prt_prefix" UNIQUE ("prefix"),
      CONSTRAINT "FK_prt_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX "IDX_prt_user_created" ON "password_reset_tokens" ("user_id", "created_at")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "password_reset_tokens"`);
  }
}
