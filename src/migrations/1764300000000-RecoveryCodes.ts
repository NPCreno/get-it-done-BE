import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-12a. recovery_codes: one-time codes that reset a forgotten password.
 * Only adds a table: `codeHash` is the SHA-256 hex of the normalized code,
 * `usedAt` is null until the code is used. Cascades with the user, so the
 * 30-day purge removes them. Looked up by (user_id, codeHash). IF NOT
 * EXISTS, so a synchronize-built database is a no-op. Hand-written; names
 * match RecoveryCodeEntity.
 */
export class RecoveryCodes1764300000000 implements MigrationInterface {
  name = 'RecoveryCodes1764300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "recovery_codes" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "codeHash" character(64) NOT NULL,
      "usedAt" TIMESTAMP WITH TIME ZONE NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_recovery_code" PRIMARY KEY ("id"),
      CONSTRAINT "FK_recovery_code_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_recovery_code_user_hash"
         ON "recovery_codes" ("user_id", "codeHash")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "recovery_codes"`);
  }
}
