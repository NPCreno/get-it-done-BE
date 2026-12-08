import { EntityManager } from 'typeorm';
import { userZone } from 'src/common/local-time';

/**
 * R6a: the zone for a user's local days: `tz` when the request sent one
 * (already validated), else the user's stored `users.timeZone`, else UTC.
 * One query only when `tz` is absent.
 */
export async function zoneFor(
  manager: EntityManager,
  userId: string,
  tz?: string,
): Promise<string> {
  if (tz) return tz;
  const rows: { timeZone: string | null }[] = await manager.query(
    `SELECT "timeZone" FROM "users" WHERE "user_id" = $1`,
    [userId],
  );
  return userZone(rows[0]?.timeZone);
}
