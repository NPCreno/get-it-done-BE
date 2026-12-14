import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-15a / FEAT-16e. Boards phase 1, additive only:
 * - task_instance_entity."position": the manual order of a task on its board
 *   (a fractional-index key, compared byte by byte, hence COLLATE "C").
 *   Null on every existing row: the board orders nulls first, newest first,
 *   which is today's order, so no backfill. Index (project_id, position).
 * - board_filters: one user's saved filters and sort per board (project);
 *   cascades with the user and the project.
 * - users."dashboardMode": 'legacy' | 'bulletin'; null = legacy.
 * IF NOT EXISTS, so a synchronize-built database is a no-op. Hand-written;
 * names match TaskInstanceEntity, BoardFilterEntity and UserEntity.
 */
export class Boards1764500000000 implements MigrationInterface {
  name = 'Boards1764500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "task_instance_entity"
         ADD COLUMN IF NOT EXISTS "position" character varying COLLATE "C" NULL`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_task_project_position"
         ON "task_instance_entity" ("project_id", "position")`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS "board_filters" (
      "user_id" character varying NOT NULL,
      "project_id" character varying NOT NULL,
      "filters" jsonb NOT NULL,
      "sort" character varying(16) NOT NULL DEFAULT 'manual',
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_board_filters" PRIMARY KEY ("user_id", "project_id"),
      CONSTRAINT "FK_board_filters_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_board_filters_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE CASCADE)`);
    await q.query(
      `ALTER TABLE "users"
         ADD COLUMN IF NOT EXISTS "dashboardMode" character varying(16) NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "dashboardMode"`);
    await q.query(`DROP TABLE IF EXISTS "board_filters"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_task_project_position"`);
    await q.query(
      `ALTER TABLE "task_instance_entity" DROP COLUMN IF EXISTS "position"`,
    );
  }
}
