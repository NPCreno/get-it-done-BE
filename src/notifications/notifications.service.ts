import {
  Injectable,
  Logger,
  MessageEvent,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Subject, Observable, filter, map } from 'rxjs';
import { withHeartbeatAndExpiry } from './notification-stream';
import { decodeCursor, encodeCursor } from './notification-cursor';
import { NotificationDto, toNotificationDto } from './notification.dto';
import { TaskStreakService } from 'src/task/task-streak.service';
import { NotificationsEntity } from './models/notifications.entity';
import { DeepPartial, Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import * as notificationRulesJson from './notification.rules.json';
import { User } from 'src/user/models/user.interface';
import { awardKeyFor } from './award-key';
import { UserAwardEntity } from './models/user-award.entity';
import { NotificationRule } from './models/notification.interfaces';
import { API_CONTRACT } from 'src/common/api-contract';
import { newId } from 'src/common/ids';
import {
  CHAT_UNREAD_CHANGED,
  ChatUnreadChangedEvent,
} from 'src/chat/chat-events';
import {
  DESCRIPTION_EDITING,
  DescriptionEditingEvent,
  NOTIFICATION_CREATED,
  NotificationCreatedEvent,
  TASKS_CHANGED,
  TasksChangedEvent,
  tasksEventRecipients,
} from 'src/task/task-events';
import {
  TASK_COMMENTS_CHANGED,
  TaskCommentsChangedEvent,
} from 'src/task/task-comment-events';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('NotificationsService');
  private notificationSubject = new Subject<{
    userId: string;
    event: MessageEvent;
  }>();

  constructor(
    private readonly taskStreakService: TaskStreakService,
    @InjectRepository(NotificationsEntity)
    private readonly notificationsRepository: Repository<NotificationsEntity>,
  ) {}

  /**
   * Awards are given once: each matched rule maps to an award key
   * (`awardKeyFor`), recorded in `user_awards` in the same transaction as the
   * notification row. SSE is sent only after that commit.
   * Known gap (no outbox, FU3): a crash between the status commit and this
   * listener, or a DB error here, loses that completion's awards without retry.
   */
  @OnEvent('task.completed')
  async handleTaskCompletion(payload: {
    userId: string;
    taskId: string;
    lifetimeCount: number;
  }) {
    const { userId, taskId, lifetimeCount } = payload;
    const streak = await this.taskStreakService.getStreakInfo(userId);
    let given = 0;

    for (const notifType of notificationRulesJson.notifTypes) {
      for (const rules of Object.values(notifType)) {
        for (const rule of rules as NotificationRule[]) {
          const metricValue =
            rule.type === 'streak' ? streak.count : lifetimeCount;
          const awardKey = awardKeyFor(rule, metricValue, {
            streakStart: streak.start,
          });
          if (!awardKey) continue;

          try {
            const notification = await this.giveAward(
              userId,
              taskId,
              rule,
              awardKey,
              lifetimeCount,
              streak.count,
            );
            if (notification) {
              given++;
              this.sendNotification(userId, notification);
            }
          } catch (error: any) {
            // The award and its notification roll back together; no retry.
            this.logger.error(
              `Award ${awardKey} failed for task ${taskId}: ${error?.message}`,
            );
          }
        }
      }
    }
    this.logger.debug(
      `task.completed handled: task ${taskId}, awards given ${given}`,
    );
  }

  /** Inserts the award and its notification in one transaction; null when already given. */
  private giveAward(
    userId: string,
    taskId: string,
    rule: NotificationRule,
    awardKey: string,
    lifetimeCount: number,
    currentStreak: number,
  ): Promise<NotificationsEntity | null> {
    return this.notificationsRepository.manager.transaction(async (manager) => {
      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(UserAwardEntity)
        .values({ user_id: userId, award_key: awardKey })
        .orIgnore()
        .returning('award_key')
        .execute();
      const raw = inserted.raw as unknown[];
      if (!raw || raw.length === 0) return null;

      const notification = manager.create(NotificationsEntity, {
        notif_id: newId('notif'),
        user: { user_id: userId } as User,
        type: rule.type,
        title: rule.title,
        message: rule.message
          .replace('{count}', String(lifetimeCount))
          .replace('{streak}', String(currentStreak))
          .replace('{taskId}', taskId),
        read: false,
        actionType: rule.actionType,
        actionTarget: rule.actionTarget,
        metadata: {
          ...rule.metadata,
          completedCount: lifetimeCount,
          currentStreak,
          taskId,
        },
      } as DeepPartial<NotificationsEntity>);
      return manager.save(notification);
    });
  }

  /** Only the caller's own events: the subject is shared by every user. */
  getNotificationStream(
    userId: string,
    expiresAtMs?: number,
  ): Observable<MessageEvent> {
    const live = this.notificationSubject.pipe(
      filter((e) => e.userId === userId),
      map((e) => e.event),
    );
    return withHeartbeatAndExpiry(live, { expiresAtMs });
  }

  /** Called only after the notification row is committed. */
  sendNotification(userId: string, notification: NotificationsEntity) {
    const dto = toNotificationDto(notification);
    this.notificationSubject.next({
      userId,
      event: {
        id: dto.notif_id,
        type: 'notification',
        data: JSON.stringify(dto),
      },
    });
  }

  /**
   * FEAT-08a: a chat write changed these users' unread counts. One `chat`
   * event per user on their stream, with no notification id (Nest numbers
   * id-less frames, as for `ping`) and no text or counts: the FE refetches
   * GET /api/chat/unread.
   */
  @OnEvent(CHAT_UNREAD_CHANGED)
  handleChatUnreadChanged(payload: ChatUnreadChangedEvent) {
    const data = JSON.stringify({ project_id: payload.projectId });
    for (const userId of new Set(payload.userIds)) {
      this.notificationSubject.next({
        userId,
        event: { type: API_CONTRACT.chat.sseEventType, data },
      });
    }
  }

  /**
   * FEAT-09a (D3): a task in a shared project changed. One `tasks` event
   * (data `{project_id}`) to the owner and the members (members only while
   * the project is not deleted), minus the actor; plus `alsoNotify` (a
   * removed member). No task text, no notification row: the FE refetches.
   */
  @OnEvent(TASKS_CHANGED)
  async handleTasksChanged(payload: TasksChangedEvent) {
    try {
      const recipients = await this.tasksRecipients(payload);
      const data = JSON.stringify({ project_id: payload.projectId });
      for (const userId of recipients) {
        this.notificationSubject.next({
          userId,
          event: { type: API_CONTRACT.tasks.sseEventType, data },
        });
      }
    } catch (error: any) {
      this.logger.error(`tasks event failed: ${error?.message}`);
    }
  }

  /**
   * FEAT-29: a comment on a task of a shared project was added, changed or
   * taken away. Same people as the `tasks` event; the FE refetches.
   */
  @OnEvent(TASK_COMMENTS_CHANGED)
  async handleCommentsChanged(payload: TaskCommentsChangedEvent) {
    try {
      const recipients = await this.tasksRecipients(payload);
      const data = JSON.stringify({
        project_id: payload.projectId,
        task_id: payload.taskId,
        template_id: payload.templateId,
      });
      for (const userId of recipients) {
        this.notificationSubject.next({
          userId,
          event: { type: API_CONTRACT.comments.sseEventType, data },
        });
      }
    } catch (error: any) {
      this.logger.error(`comments event failed: ${error?.message}`);
    }
  }

  /** FEAT-30: who is editing a task's description, to the others on its project. */
  @OnEvent(DESCRIPTION_EDITING)
  async handleDescriptionEditing(payload: DescriptionEditingEvent) {
    try {
      const { taskId, username, editing } = payload;
      const data = JSON.stringify({ task_id: taskId, username, editing });
      for (const userId of await this.tasksRecipients(payload))
        this.notificationSubject.next({
          userId,
          event: { type: API_CONTRACT.descriptions.sseEventType, data },
        });
    } catch (error: any) {
      this.logger.error(`description event failed: ${error?.message}`);
    }
  }

  private async tasksRecipients(
    e: Pick<TasksChangedEvent, 'projectId' | 'actorId' | 'alsoNotify'>,
  ): Promise<string[]> {
    const rows: { owner_id: string; member_ids: string[] | null }[] =
      await this.notificationsRepository.query(
        `SELECT p."user_id" AS "owner_id",
                array_agg(m."user_id") FILTER (WHERE m."user_id" IS NOT NULL)
                  AS "member_ids"
           FROM "project_entity" p
           LEFT JOIN "project_members" m
             ON m."project_id" = p."project_id" AND p."deletedAt" IS NULL
          WHERE p."project_id" = $1
          GROUP BY p."user_id"`,
        [e.projectId],
      );
    return tasksEventRecipients(
      rows[0]?.owner_id ?? null,
      rows[0]?.member_ids ?? [],
      e.actorId,
      e.alsoNotify,
    );
  }

  /** FEAT-09a (D4): a notification committed by TaskAssignService. */
  @OnEvent(NOTIFICATION_CREATED)
  handleNotificationCreated(payload: NotificationCreatedEvent) {
    this.sendNotification(payload.userId, payload.notification);
  }

  async list(
    userId: string,
    limit = 50,
    cursor?: string,
    unreadOnly = false,
  ): Promise<{
    items: NotificationDto[];
    unread_count: number;
    next_cursor: string | null;
  }> {
    // R4a: newest createdAt first (a scheduled row is stamped 09:00 even when
    // made later), id breaks ties. The cursor is still the last row's id; the
    // page continues after that row's (createdAt, id).
    const page = this.notificationsRepository
      .createQueryBuilder('n')
      .where('"n"."user_id" = :uid', { uid: userId })
      .orderBy('n.createdAt', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .take(limit + 1);
    if (cursor)
      page.andWhere(
        `("n"."createdAt", "n"."id") < (SELECT a."createdAt", a."id"
           FROM "notifications" a WHERE a."id" = :before)`,
        { before: decodeCursor(cursor) },
      );
    if (unreadOnly) page.andWhere('n.read = false');
    const rows = await page.getMany();
    const unread_count = await this.notificationsRepository
      .createQueryBuilder('n')
      .where('"n"."user_id" = :uid', { uid: userId })
      .andWhere('n.read = false')
      .getCount();
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    return {
      items: items.map(toNotificationDto),
      unread_count,
      next_cursor: hasMore ? encodeCursor(items[items.length - 1].id) : null,
    };
  }

  /** Idempotent. A missing row and another user's row are the same 404. */
  async markRead(userId: string, notifId: string): Promise<void> {
    const res = await this.notificationsRepository
      .createQueryBuilder()
      .update(NotificationsEntity)
      .set({ read: true })
      .where('"notif_id" = :notifId AND "user_id" = :uid', {
        notifId,
        uid: userId,
      })
      .andWhere('"deletedAt" IS NULL')
      .execute();
    if (!res.affected) throw new NotFoundException('Notification not found');
  }

  async markAllRead(userId: string): Promise<number> {
    const res = await this.notificationsRepository
      .createQueryBuilder()
      .update(NotificationsEntity)
      .set({ read: true })
      .where('"user_id" = :uid AND "read" = false', { uid: userId })
      .andWhere('"deletedAt" IS NULL')
      .execute();
    return res.affected ?? 0;
  }

  /**
   * R4a: rows with a dedupeKey (reminders, summaries, ...) are soft-deleted,
   * so their key stays and a later catch-up does not make them again; the
   * older kinds are deleted as before.
   */
  async clearNotifications(user_id: string) {
    await this.notificationsRepository.query(
      `UPDATE "notifications" SET "deletedAt" = now()
        WHERE "user_id" = $1 AND "dedupeKey" IS NOT NULL AND "deletedAt" IS NULL`,
      [user_id],
    );
    await this.notificationsRepository.query(
      `DELETE FROM "notifications" WHERE "user_id" = $1 AND "dedupeKey" IS NULL`,
      [user_id],
    );
  }
}
