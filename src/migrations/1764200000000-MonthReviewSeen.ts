import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * RD-5a. users."monthReviewSeen": the month (`YYYY-MM`, in the user's zone)
 * in which the user last opened or dismissed the "month in review" card;
 * null = never. The FE shows the card when it is not the current month.
 * No backfill, no CHECK: UpdatePreferencesDto is the boundary (format) and
 * AccountService (not after the current month), like the other preference
 * columns. IF NOT EXISTS / IF EXISTS, so a synchronize-built database is a
 * no-op. Hand-written; the column matches UserEntity.
 */
export class MonthReviewSeen1764200000000 implements MigrationInterface {
  name = 'MonthReviewSeen1764200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "monthReviewSeen" character varying(7) NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "monthReviewSeen"`,
    );
  }
}
