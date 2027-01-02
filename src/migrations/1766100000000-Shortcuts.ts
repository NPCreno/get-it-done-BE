import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-34: a person's keyboard shortcuts. One new nullable column without a
 * default (null = all defaults), so no row is rewritten. IF NOT EXISTS, so a
 * synchronize-built database is a no-op. Hand-written.
 */
export class Shortcuts1766100000000 implements MigrationInterface {
  name = 'Shortcuts1766100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "shortcuts" jsonb NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "shortcuts"`);
  }
}
