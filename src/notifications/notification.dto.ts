import { NotificationsEntity } from './models/notifications.entity';

/**
 * Public shape (API_CONTRACT.notifications.fields.item). Never spread the
 * entity: metadata, dedupeKey and user stay private. R4a adds actionTarget,
 * the link the FE opens (`/projects/{id}`, `/dashboard`, `/profileSettings`;
 * older rows carry `/achievements`, `/rewards`, `/tasks`, ... which the FE
 * treats as no link).
 */
export interface NotificationDto {
  notif_id: string;
  type: NotificationsEntity['type'];
  title: string;
  message: string;
  read: boolean;
  actionType: NotificationsEntity['actionType'] | null;
  actionTarget: string | null;
  createdAt: string;
}

export function toNotificationDto(n: NotificationsEntity): NotificationDto {
  return {
    notif_id: n.notif_id,
    type: n.type,
    title: n.title,
    message: n.message,
    read: n.read,
    actionType: n.actionType ?? null,
    actionTarget: n.actionTarget ?? null,
    createdAt: new Date(n.createdAt).toISOString(),
  };
}
