import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-27: how a user left each of their tables (filters, group, sort and
 * columns). One new table; no existing row changes. A row goes with its user
 * and its project. IF NOT EXISTS, so a synchronize-built database is a no-op.
 * Hand-written; names match TableViewEntity.
 */
export class TableViews1765500000000 implements MigrationInterface {
  name = 'TableViews1765500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "table_views" (
      "user_id" character varying NOT NULL,
      "list_key" character varying(140) NOT NULL,
      "project_id" character varying NULL,
      "view" jsonb NOT NULL,
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_table_view" PRIMARY KEY ("user_id", "list_key"),
      CONSTRAINT "FK_table_view_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_table_view_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE CASCADE)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "table_views"`);
  }
}
