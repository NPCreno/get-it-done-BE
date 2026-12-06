import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BUG-09a and BUG-10 (plan 56a).
 *
 * 1. task_instance_entity."occurrenceDate" date NULL: the local calendar date
 *    a generated instance is for. Backfilled for generated instances (those
 *    with a template) as due_date::date: the old generator made every one at
 *    23:59 in the process zone, UTC. Where a (template, date) pair already
 *    has several rows, the oldest (createdAt, then id) gets the date and the
 *    others stay NULL; no row is deleted. Then the unique partial index
 *    UQ_task_template_occurrence on ("templateId", "occurrenceDate") WHERE
 *    "occurrenceDate" IS NOT NULL, which the generator's
 *    ON CONFLICT DO NOTHING inserts rely on. It includes soft-deleted rows,
 *    so a deleted occurrence is never recreated.
 * 2. users."identityChangedAt" becomes nullable without a default; NULL =
 *    never changed, so the six-month rule lets a new account rename once.
 *    Rows that never changed since signup (within 5 s of createdAt: the old
 *    column default) become NULL.
 *
 * IF [NOT] EXISTS throughout, and the backfill never takes a date another
 * row already holds, so a synchronize-built database is safe. Names match
 * TaskInstanceEntity and UserEntity.
 *
 * Rehearsal checks: generated instances left without a date (the duplicates
 * only) and users whose identityChangedAt is now NULL.
 */
export class RecurringOccurrences1764100000000 implements MigrationInterface {
  name = 'RecurringOccurrences1764100000000';

  public async up(q: QueryRunner): Promise<void> {
    // 1. occurrenceDate
    await q.query(`ALTER TABLE "task_instance_entity"
      ADD COLUMN IF NOT EXISTS "occurrenceDate" date NULL`);
    await q.query(`UPDATE "task_instance_entity" i
         SET "occurrenceDate" = r.d
        FROM (SELECT id, due_date::date AS d,
                     row_number() OVER (
                       PARTITION BY "templateId", due_date::date
                       ORDER BY "createdAt", id) AS n
                FROM "task_instance_entity"
               WHERE "templateId" IS NOT NULL
                 AND due_date IS NOT NULL
                 AND "occurrenceDate" IS NULL) r
       WHERE i.id = r.id
         AND r.n = 1
         AND NOT EXISTS (
               SELECT 1 FROM "task_instance_entity" x
                WHERE x."templateId" = i."templateId"
                  AND x."occurrenceDate" = r.d)`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_task_template_occurrence"
      ON "task_instance_entity" ("templateId", "occurrenceDate")
      WHERE "occurrenceDate" IS NOT NULL`);

    // 2. identityChangedAt
    await q.query(`ALTER TABLE "users"
      ALTER COLUMN "identityChangedAt" DROP NOT NULL,
      ALTER COLUMN "identityChangedAt" DROP DEFAULT`);
    await q.query(`UPDATE "users" SET "identityChangedAt" = NULL
       WHERE "identityChangedAt" IS NOT NULL
         AND abs(extract(epoch FROM "identityChangedAt" - "createdAt")) < 5`);
  }

  /**
   * Drops the column and the index (due dates the generator moved to 23:59
   * local stay). identityChangedAt goes back to NOT NULL DEFAULT now(), NULL
   * rows taking createdAt (what the old default gave them).
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_task_template_occurrence"`);
    await q.query(`ALTER TABLE "task_instance_entity"
      DROP COLUMN IF EXISTS "occurrenceDate"`);
    await q.query(`UPDATE "users" SET "identityChangedAt" = "createdAt"
       WHERE "identityChangedAt" IS NULL`);
    await q.query(`ALTER TABLE "users"
      ALTER COLUMN "identityChangedAt" SET DEFAULT now(),
      ALTER COLUMN "identityChangedAt" SET NOT NULL`);
  }
}
