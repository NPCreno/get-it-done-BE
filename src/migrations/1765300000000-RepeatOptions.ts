import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FEAT-25: more repeat options. Three new columns on the repeating templates,
 * no existing row changes (a template without `rrule` keeps repeating by its
 * old Day/Week/Month columns):
 * - rrule: the rule as an iCal RRULE (`src/task/repeat-rule.ts`).
 * - rrule_start: the local calendar date it counts from.
 * - count_before: times already used up from a COUNT rule before that date
 *   (the ones done before the schedule was last changed).
 * IF NOT EXISTS, so a synchronize-built database is a no-op.
 */
export class RepeatOptions1765300000000 implements MigrationInterface {
  name = 'RepeatOptions1765300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "task_template_entity"
      ADD COLUMN IF NOT EXISTS "rrule" character varying(200) NULL,
      ADD COLUMN IF NOT EXISTS "rrule_start" date NULL,
      ADD COLUMN IF NOT EXISTS "count_before" integer NOT NULL DEFAULT 0`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "task_template_entity"
      DROP COLUMN IF EXISTS "count_before",
      DROP COLUMN IF EXISTS "rrule_start",
      DROP COLUMN IF EXISTS "rrule"`);
  }
}
