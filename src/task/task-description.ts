import { EntityManager } from 'typeorm';
import { SaveDescriptionDto, SavedDescription } from './dto/description-dto';

const ROWS = {
  task: { table: 'task_instance_entity', id: 'task_id' },
  project: { table: 'project_entity', id: 'project_id' },
} as const;

const clean = (v: string | null) =>
  v === null || v.trim() === '' ? null : v.replace(/\r\n?/g, '\n');

/**
 * FEAT-30: writes a description only over the text the edit started from
 * (`base`), in the caller's transaction. The row is locked, so of two saves
 * from the same text one wins and the other is told. `before` is the text it
 * replaced, null when nothing was written. Access is the caller's job.
 */
export async function saveDescription(
  m: EntityManager,
  kind: keyof typeof ROWS,
  rowId: string,
  dto: SaveDescriptionDto,
): Promise<{ result: SavedDescription; before: { text: string } | null }> {
  const { table, id } = ROWS[kind];
  const rows: { description: string | null }[] = await m.query(
    `SELECT "description" FROM "${table}" WHERE "${id}" = $1 FOR UPDATE`,
    [rowId],
  );
  const current = clean(rows[0]?.description ?? null);
  const next = clean(dto.description);
  if (current === next)
    return {
      result: { saved: true, description: current, by: null },
      before: null,
    };
  if (current !== clean(dto.base))
    return {
      result: { saved: false, description: current, by: null },
      before: null,
    };
  await m.query(
    `UPDATE "${table}" SET "description" = $2, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "${id}" = $1`,
    [rowId, next],
  );
  return {
    result: { saved: true, description: next, by: null },
    before: { text: current ?? '' },
  };
}
