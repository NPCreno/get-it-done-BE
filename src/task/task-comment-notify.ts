import { DeepPartial, EntityManager } from 'typeorm';
import { newId } from 'src/common/ids';
import { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import { commentOn } from './task-comment-sql';
import { CommentPerson } from './task-comment-timeline';

/** The quoted text in a notification. Pure. */
export function quote(body: string, max = 140): string {
  const line = body.replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  return `“${chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line}”`;
}

/**
 * FEAT-29: a mention always tells the person. A comment tells who the task is
 * for and everyone who commented before. Only people still on the project,
 * never the writer, one notification each.
 */
export async function notifyComment(
  m: EntityManager,
  c: {
    task_id: string;
    title: string;
    project_id: string | null;
    responsible_id: string;
    people: CommentPerson[];
    commentId: string;
    body: string;
    actorId: string;
    mentioned: string[];
    toOthers: boolean;
  },
): Promise<NotificationsEntity[]> {
  const mentioned = new Set(c.mentioned);
  const others = new Set<string>();
  if (c.toOthers) {
    const before: { user_id: string }[] = await m.query(
      `SELECT DISTINCT c."user_id" FROM "task_instance_entity" t
         JOIN "task_comments" c ON ${commentOn('t')}
        WHERE t."task_id" = $1 AND c."shared" AND c."deleted_at" IS NULL`,
      [c.task_id],
    );
    for (const id of [c.responsible_id, ...before.map((r) => r.user_id)])
      if (!mentioned.has(id)) others.add(id);
  }
  const actor =
    c.people.find((p) => p.user_id === c.actorId)?.username ?? 'Someone';
  const out: NotificationsEntity[] = [];
  for (const { user_id } of c.people) {
    const isMention = mentioned.has(user_id);
    if (user_id === c.actorId || (!isMention && !others.has(user_id))) continue;
    const dedupeKey = `comment:${c.commentId}`;
    // An edit that adds a mention: they may have the plain one already.
    await m.query(
      `DELETE FROM "notifications" WHERE "user_id" = $1 AND "dedupeKey" = $2`,
      [user_id, dedupeKey],
    );
    out.push(
      await m.save(
        m.create(NotificationsEntity, {
          notif_id: newId('notif'),
          user: { user_id },
          type: isMention ? 'mention' : 'comment',
          title: `${actor} ${isMention ? 'mentioned you' : 'commented'} on ${c.title}`,
          message: quote(c.body),
          read: false,
          actionType: 'acknowledge',
          actionTarget: `/projects/${c.project_id}?task=${encodeURIComponent(c.task_id)}&comment=${c.commentId}`,
          metadata: {
            taskId: c.task_id,
            projectId: c.project_id,
            commentId: c.commentId,
          },
          dedupeKey,
        } as DeepPartial<NotificationsEntity>),
      ),
    );
  }
  return out;
}
