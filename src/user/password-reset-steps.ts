import type { EntityManager } from 'typeorm';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- bcrypt ships no type declarations
const bcrypt = require('bcrypt');
import type { AuthService } from 'src/auth/auth.service';
import { insertScheduled } from 'src/notifications/schedule/notification-insert';
import type { ScheduledNotification } from 'src/notifications/schedule/notification-copy';
import type { NotificationsEntity } from 'src/notifications/models/notifications.entity';

/** bcrypt cost for a password set by a reset (same as signup and change). */
export const RESET_BCRYPT_COST = 12;

/**
 * The steps every forgotten-password reset shares (FEAT-12a recovery codes,
 * FEAT-02a email links), inside the caller's transaction after it has
 * proved the reset: the new password (bcrypt 12) and `passwordChangedAt`,
 * every refresh session ended (none kept: the caller is not signed in), and
 * one notification. FEAT-04a: also `hasPassword` (an account made by an
 * outside sign-in now has a password). Returns the inserted notification rows for the SSE push
 * after the commit.
 */
export async function applyPasswordReset(
  m: EntityManager,
  auth: Pick<AuthService, 'revokeOtherSessions'>,
  userId: string,
  newPassword: string,
  notification: ScheduledNotification,
): Promise<NotificationsEntity[]> {
  const hash: string = await bcrypt.hash(newPassword, RESET_BCRYPT_COST);
  await m.query(
    `UPDATE "users" SET "password" = $2, "passwordChangedAt" = now(),
            "hasPassword" = true
      WHERE "user_id" = $1`,
    [userId, hash],
  );
  await auth.revokeOtherSessions(m, userId, undefined);
  return insertScheduled(m, userId, [notification]);
}
