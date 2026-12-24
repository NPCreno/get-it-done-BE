import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-06. feedback: what users send from the Feedback page. Only adds a
 * table (no data change): category is bug|idea|other (CHECK), message up to
 * 2,000 characters, page the app path it was sent from (nullable). Cascades
 * with the user, so the 30-day purge removes it. IF NOT EXISTS, so a
 * synchronize-built database is a no-op. Hand-written; names match
 * FeedbackEntity.
 */
export class Feedback1764860000000 implements MigrationInterface {
  name = 'Feedback1764860000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "feedback" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "category" character varying(20) NOT NULL,
      "message" character varying(2000) NOT NULL,
      "page" character varying(200) NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_feedback" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_feedback_category"
        CHECK ("category" IN ('bug', 'idea', 'other')),
      CONSTRAINT "FK_feedback_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_feedback_created" ON "feedback" ("createdAt")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_feedback_user_created"
         ON "feedback" ("user_id", "createdAt")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "feedback"`);
  }
}
