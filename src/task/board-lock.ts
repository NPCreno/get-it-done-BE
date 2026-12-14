import { EntityManager } from 'typeorm';

/**
 * FEAT-15a: every write that changes which board a task is on, or the keys
 * of a board, takes the transaction-scoped advisory lock of each board it
 * touches, in one sorted order, so two writers never wait on each other in
 * opposite orders. Null (no project) takes no lock.
 */
export async function lockBoards(
  m: EntityManager,
  projectIds: (string | null | undefined)[],
): Promise<void> {
  const ids = [...new Set(projectIds.filter((p): p is string => !!p))].sort();
  for (const id of ids)
    await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `board:${id}`,
    ]);
}
