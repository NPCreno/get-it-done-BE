import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-16a / FEAT-16b. Bulletin dashboard, additive only:
 * - dashboard_layouts: one saved layout per user (jsonb wide, phone,
 *   background, stickers; int version for optimistic saves).
 * - user_uploads: the user's sticker and background images (files in the
 *   FE's Vercel Blob store), counted per kind.
 * Both cascade with the user. IF NOT EXISTS, so a synchronize-built
 * database is a no-op. Hand-written; names match DashboardLayoutEntity and
 * UserUploadEntity.
 */
export class Bulletin1764600000000 implements MigrationInterface {
  name = 'Bulletin1764600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "dashboard_layouts" (
      "user_id" character varying NOT NULL,
      "wide" jsonb NOT NULL,
      "phone" jsonb NOT NULL,
      "background" jsonb NULL,
      "stickers" jsonb NOT NULL,
      "version" integer NOT NULL,
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_dashboard_layouts" PRIMARY KEY ("user_id"),
      CONSTRAINT "FK_dashboard_layouts_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(`CREATE TABLE IF NOT EXISTS "user_uploads" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "kind" character varying(16) NOT NULL,
      "url" character varying(500) NOT NULL,
      "bytes" integer NOT NULL,
      "width" integer NOT NULL,
      "height" integer NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_user_uploads" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_user_uploads_kind"
        CHECK ("kind" IN ('sticker', 'background')),
      CONSTRAINT "FK_user_uploads_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE)`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_user_uploads_user_kind"
         ON "user_uploads" ("user_id", "kind")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_user_uploads_user_kind"`);
    await q.query(`DROP TABLE IF EXISTS "user_uploads"`);
    await q.query(`DROP TABLE IF EXISTS "dashboard_layouts"`);
  }
}
