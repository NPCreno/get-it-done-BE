import { DeepPartial, EntityManager } from 'typeorm';
import { newId } from 'src/common/ids';
import { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import { waitsSql } from './task-link-sql';
import { accessibleProject } from './task-scope';

export interface ReadyResult {
  notifications: NotificationsEntity[];
  /** The projects of every task that comes after: their lists changed too. */
  projects: string[];
}

/**
 * FEAT-32: a task's status changed. When it is done and was the last one a
 * task waited for, whoever that task is for hears that it is ready to start
 * (not the person who just finished it). Inside the caller's transaction.
 */
export async function tasksReady(
  m: EntityManager,
  taskId: string,
  done: boolean,
  actorId: string,
): Promise<ReadyResult> {
  const next: {
    task_id: string;
    title: string;
    project_id: string | null;
    for_id: string;
    ready: boolean;
    blocker: string | null;
    actor: string | null;
  }[] = await m.query(
    `SELECT t."task_id", t."title", t."project_id", r."id" AS "for_id",
            (t."status" <> 'Complete' AND NOT ${waitsSql('t')}
             AND u."user_id" IS NOT NULL
             AND (CASE WHEN t."project_id" IS NULL THEN t."user_id" = r."id"
                       ELSE ${accessibleProject('t."project_id"', 'r."id"')} END)) AS "ready",
            CASE WHEN (b."project_id" IS NULL AND b."user_id" = r."id")
                   OR ${accessibleProject('b."project_id"', 'r."id"')}
                 THEN b."title" END AS "blocker",
            (SELECT "username" FROM "users" WHERE "user_id" = $2) AS "actor"
       FROM "task_links" l
       JOIN "task_instance_entity" b ON b."task_id" = l."before_id"
       JOIN "task_instance_entity" t ON t."task_id" = l."after_id" AND t."deletedAt" IS NULL
      CROSS JOIN LATERAL (SELECT COALESCE(t."assignee_id", t."user_id") AS "id") r
       LEFT JOIN "users" u ON u."user_id" = r."id" AND u."deletedAt" IS NULL
      WHERE l."before_id" = $1 AND l."removed_at" IS NULL`,
    [taskId, actorId],
  );
  const notifications: NotificationsEntity[] = [];
  for (const t of next) {
    // Undone and done again: the newest says it once.
    const dedupeKey = `ready:${t.task_id}`;
    if (!done || t.ready)
      await m.query(
        `DELETE FROM "notifications" WHERE "dedupeKey" = $1 AND ($2 OR NOT "read")`,
        [dedupeKey, t.ready && done],
      );
    if (!done || !t.ready || t.for_id === actorId) continue;
    notifications.push(
      await m.save(
        m.create(NotificationsEntity, {
          notif_id: newId('notif'),
          user: { user_id: t.for_id },
          type: 'ready',
          title: `${t.title} is ready to start`,
          message:
            t.blocker === null
              ? 'The task in another project it waited for is done.'
              : `${t.actor ?? 'Someone'} finished ${t.blocker}.`,
          read: false,
          actionType: 'acknowledge',
          actionTarget: t.project_id
            ? `/projects/${t.project_id}?task=${encodeURIComponent(t.task_id)}`
            : '/dashboard',
          metadata: { taskId: t.task_id, projectId: t.project_id },
          dedupeKey,
        } as DeepPartial<NotificationsEntity>),
      ),
    );
  }
  return {
    notifications,
    projects: [
      ...new Set(next.flatMap((t) => (t.project_id ? [t.project_id] : []))),
    ],
  };
}
