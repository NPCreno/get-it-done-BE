import type { EntityManager } from 'typeorm';
import { newId } from 'src/common/ids';
import type { NotificationsEntity } from '../models/notifications.entity';
import type { ScheduledNotification } from './notification-copy';

interface InsertedRow {
  id: number;
  notif_id: string;
  type: NotificationsEntity['type'];
  title: string;
  message: string;
  read: boolean;
  actionType: NotificationsEntity['actionType'] | null;
  actionTarget: string | null;
  createdAt: Date;
  dedupeKey: string;
}

/**
 * R4a: stores server-made notifications for one user, each at most once:
 * ON CONFLICT on UQ_notification_dedupe (user_id, dedupeKey) does nothing,
 * so a repeat catch-up, a retry or two parallel requests add no second row.
 * Rows the user cleared stay soft-deleted, so they are not made again.
 * Returns only the rows this call inserted (for the SSE push).
 * `createdAt` is a `timestamp` (UTC wall time): passed as timestamptz and
 * converted, so the host zone never matters.
 */
export async function insertScheduled(
  m: Pick<EntityManager, 'query'>,
  userId: string,
  items: readonly ScheduledNotification[],
): Promise<NotificationsEntity[]> {
  if (items.length === 0) return [];
  const params: unknown[] = [userId];
  const values = items.map((n) => {
    const at = params.length;
    params.push(
      newId('notif'),
      n.type,
      n.title,
      n.message,
      n.actionTarget,
      n.metadata ? JSON.stringify(n.metadata) : null,
      n.createdAt.toISOString(),
      n.dedupeKey,
    );
    const p = (i: number) => `$${at + i}`;
    return `(${p(1)}, $1, ${p(2)}, ${p(3)}, ${p(4)}, false, ${p(5)}, ${p(6)},
      (${p(7)}::timestamptz AT TIME ZONE 'UTC'), (${p(7)}::timestamptz AT TIME ZONE 'UTC'), ${p(8)})`;
  });
  const rows: InsertedRow[] = await m.query(
    `INSERT INTO "notifications"
       ("notif_id", "user_id", "type", "title", "message", "read",
        "actionTarget", "metadata", "createdAt", "updatedAt", "dedupeKey")
     VALUES ${values.join(',\n')}
     ON CONFLICT ("user_id", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
     RETURNING "id", "notif_id", "type", "title", "message", "read",
               "actionType", "actionTarget", "createdAt", "dedupeKey"`,
    params,
  );
  return rows.map(
    (r) =>
      ({
        ...r,
        user: { user_id: userId },
      }) as unknown as NotificationsEntity,
  );
}
