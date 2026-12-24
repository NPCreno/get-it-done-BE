import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-04a. user_identities: outside sign-ins (Google, Discord) connected to
 * an account, unique per (provider, subject) and per (user_id, provider);
 * FK CASCADE. users."hasPassword" (boolean NOT NULL DEFAULT true): false
 * only for an account made by an outside sign-in, until a password reset.
 * The default fills every existing row without a table rewrite (Postgres
 * 11+), so every current account keeps hasPassword = true. IF NOT EXISTS,
 * so a synchronize-built database is a no-op. down() drops both.
 * Hand-written; names match the entities.
 */
export class SocialIdentities1764830000000 implements MigrationInterface {
  name = 'SocialIdentities1764830000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "hasPassword" boolean NOT NULL DEFAULT true`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS "user_identities" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "provider" character varying(16) NOT NULL,
      "subject" character varying(255) NOT NULL,
      "email" character varying(320) NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "lastUsedAt" TIMESTAMP WITH TIME ZONE NULL,
      CONSTRAINT "PK_user_identity" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_user_identity_subject" UNIQUE ("provider", "subject"),
      CONSTRAINT "UQ_user_identity_user_provider" UNIQUE ("user_id", "provider"),
      CONSTRAINT "FK_user_identity_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_identity_user" ON "user_identities" ("user_id")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "user_identities"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "hasPassword"`);
  }
}
