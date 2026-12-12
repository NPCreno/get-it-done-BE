import { MailMessage } from 'src/mail/mailer';
import { renderTemplate } from 'src/mail/templates';
import { RESET_TTL_MINUTES } from './reset-token';

/**
 * FEAT-01a emails, filled from the designed templates (src/mail/templates/letter).
 * Subjects come from the design handover (they are not in the files).
 */
export const RESET_SUBJECT = 'Reset your Get It Done password';
export const CHANGED_SUBJECT = 'Your Get It Done password was changed';

export const firstName = (fullname: string | null | undefined): string =>
  (fullname ?? '').trim().split(/\s+/)[0] || 'there';

/**
 * "13 Dec 2026, 3:04 pm" in the user's zone. No zone, or an invalid one:
 * UTC, with "UTC" appended so the time is not mistaken for local.
 */
export function formatChangedAt(
  at: Date,
  timeZone: string | null | undefined,
): string {
  const opts: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  };
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone }).format(at);
    } catch {
      /* invalid zone: fall through to UTC */
    }
  }
  return `${new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(at)} UTC`;
}

export function resetPasswordEmail(
  to: string,
  fullname: string,
  resetUrl: string,
): MailMessage {
  const { html, text } = renderTemplate('reset-password', {
    firstName: firstName(fullname),
    resetUrl,
    expiresInMinutes: String(RESET_TTL_MINUTES),
  });
  return { to, subject: RESET_SUBJECT, html, text };
}

export function passwordChangedEmail(
  to: string,
  fullname: string,
  changedAt: Date,
  timeZone: string | null,
  frontendUrl: string,
): MailMessage {
  const { html, text } = renderTemplate('password-changed', {
    firstName: firstName(fullname),
    changedAt: formatChangedAt(changedAt, timeZone),
    forgotPasswordUrl: `${frontendUrl.replace(/\/+$/, '')}/forgot-password`,
  });
  return { to, subject: CHANGED_SUBJECT, html, text };
}
