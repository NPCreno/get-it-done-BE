import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-21a. Trash: `trash_items` (one row per deleted task, repeating series
 * or project, for the person who deleted it) and a nullable `trash_id` on
 * task_instance_entity, task_template_entity and project_entity (the entry a
 * row was deleted with). Adds only (no data change): rows deleted before this
 * release have no entry, so they stay hidden as before and are not purged.
 * IF NOT EXISTS, so a synchronize-built database is a no-op. Hand-written;
 * names match TrashItemEntity and the trash_id indexes.
 */
export class Trash1764900000000 implements MigrationInterface {
  name = 'Trash1764900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "trash_items" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "user_id" character varying NOT NULL,
      "kind" character varying(10) NOT NULL,
      "task_id" character varying NULL,
      "template_id" integer NULL,
      "project_id" character varying NULL,
      "title" character varying(200) NOT NULL,
      "trashedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_trash_items" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_trash_kind" CHECK ("kind" IN ('task', 'series', 'project')),
      CONSTRAINT "CHK_trash_ref" CHECK (("kind" = 'task' AND "task_id" IS NOT NULL AND "template_id" IS NULL AND "project_id" IS NULL)
    OR ("kind" = 'series' AND "template_id" IS NOT NULL AND "task_id" IS NULL AND "project_id" IS NULL)
    OR ("kind" = 'project' AND "project_id" IS NOT NULL AND "task_id" IS NULL AND "template_id" IS NULL)),
      CONSTRAINT "FK_trash_user" FOREIGN KEY ("user_id")
        REFERENCES "users"("user_id") ON DELETE CASCADE,
      CONSTRAINT "FK_trash_task" FOREIGN KEY ("task_id")
        REFERENCES "task_instance_entity"("task_id") ON DELETE CASCADE,
      CONSTRAINT "FK_trash_template" FOREIGN KEY ("template_id")
        REFERENCES "task_template_entity"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_trash_project" FOREIGN KEY ("project_id")
        REFERENCES "project_entity"("project_id") ON DELETE CASCADE)`);
    for (const [name, cols] of [
      ['IDX_trash_user_trashed', '"user_id", "trashedAt"'],
      ['IDX_trash_trashed', '"trashedAt"'],
      ['IDX_trash_task', '"task_id"'],
      ['IDX_trash_template', '"template_id"'],
      ['IDX_trash_project', '"project_id"'],
    ])
      await q.query(
        `CREATE INDEX IF NOT EXISTS "${name}" ON "trash_items" (${cols})`,
      );
    for (const [table, index] of [
      ['task_instance_entity', 'IDX_task_instance_trash'],
      ['task_template_entity', 'IDX_task_template_trash'],
      ['project_entity', 'IDX_project_trash'],
    ]) {
      await q.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "trash_id" uuid NULL`,
      );
      await q.query(
        `CREATE INDEX IF NOT EXISTS "${index}" ON "${table}" ("trash_id")`,
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "trash_items"`);
    for (const [table, index] of [
      ['task_instance_entity', 'IDX_task_instance_trash'],
      ['task_template_entity', 'IDX_task_template_trash'],
      ['project_entity', 'IDX_project_trash'],
    ]) {
      await q.query(`DROP INDEX IF EXISTS "${index}"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "trash_id"`);
    }
  }
}
