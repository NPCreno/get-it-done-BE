import { API_CONTRACT } from 'src/common/api-contract';

/**
 * FEAT-02a: the password-reset email. Plain HTML (no images, no tracking
 * pixel, inline styles only) and the same words as text. The name is
 * escaped for HTML; the link is ours (FRONTEND_URL + a base64url token),
 * escaped too for safety.
 */
export const RESET_EMAIL_SUBJECT = 'Reset your Get It Done password';

export interface EmailContent {
  subject: string;
  htmlContent: string;
  textContent: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** The first word of the full name; "there" when there is none. */
export function firstName(fullname: string | null | undefined): string {
  const first = (fullname ?? '').trim().split(/\s+/)[0] ?? '';
  // Control characters never belong in a greeting (or a text email).
  // eslint-disable-next-line no-control-regex
  const clean = first.replace(/[\u0000-\u001f\u007f]/g, '');
  return clean === '' ? 'there' : clean;
}

export function passwordResetEmail(name: string, link: string): EmailContent {
  const minutes = API_CONTRACT.passwordReset.linkMinutes;
  const greeting = `Hi ${firstName(name)},`;
  const asked =
    'Someone asked to reset the password for your Get It Done account.';
  const once = `The link works once and expires in ${minutes} minutes.`;
  const ignore = "Didn't ask? Ignore this email. Your password stays the same.";
  const href = escapeHtml(link);

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(RESET_EMAIL_SUBJECT)}</title></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#1f2933;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">
<p>${escapeHtml(greeting)}</p>
<p>${escapeHtml(asked)}</p>
<p style="margin:24px 0"><a href="${href}" style="display:inline-block;padding:12px 20px;background:#1f6feb;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold">Set a new password</a></p>
<p>Or copy this link into your browser:<br><a href="${href}" style="color:#1f6feb;word-break:break-all">${href}</a></p>
<p>${escapeHtml(once)}</p>
<p>${escapeHtml(ignore)}</p>
</body>
</html>`;

  const textContent = [
    greeting,
    '',
    asked,
    '',
    'Set a new password:',
    link,
    '',
    once,
    '',
    ignore,
    '',
  ].join('\n');

  return { subject: RESET_EMAIL_SUBJECT, htmlContent, textContent };
}
