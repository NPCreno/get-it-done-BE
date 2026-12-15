import { readFileSync } from 'fs';
import { join } from 'path';
import { API_CONTRACT } from 'src/common/api-contract';

/**
 * FEAT-02a: the password-reset email. FEAT-02b: the HTML and text parts are
 * the "Letter" design's final files (the Get It Done transactional emails
 * canvas, emails/letter/), kept unchanged in `templates/` and copied to
 * dist by nest-cli.json's assets. They are filled with a plain
 * find-and-replace of `{{name}}` placeholders: every value HTML-escaped in
 * the HTML part, raw in the text part. No images, no tracking pixel, no web
 * fonts; the files carry their own Outlook and dark-mode workarounds.
 */
export const RESET_EMAIL_SUBJECT = 'Reset your Get It Done password';

export interface EmailContent {
  subject: string;
  htmlContent: string;
  textContent: string;
}

const TEMPLATES = join(__dirname, 'templates');

/** Read once at load, so a missing file fails the boot, not a send. */
const RESET_HTML = readFileSync(join(TEMPLATES, 'reset-password.html'), 'utf8');
const RESET_TEXT = readFileSync(join(TEMPLATES, 'reset-password.txt'), 'utf8');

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

/**
 * Replaces every `{{key}}` with its value (a function replacement, so a `$`
 * in a value is never read as a pattern). Throws if the template holds a
 * placeholder with no value, or a malformed `{{`, which only a changed
 * template file can cause. Only the template is checked, never the filled
 * result, so a value that itself contains `{{` (a name like "{{Ada") is
 * sent as is.
 */
export function fillTemplate(
  template: string,
  values: Record<string, string>,
): string {
  const has = (key: string) =>
    Object.prototype.hasOwnProperty.call(values, key);
  const PLACEHOLDER = /\{\{(\w+)\}\}/g;
  const leftover = template.replace(PLACEHOLDER, (whole, key: string) =>
    has(key) ? '' : whole,
  );
  if (leftover.includes('{{')) {
    throw new Error('email template has an unfilled placeholder');
  }
  return template.replace(PLACEHOLDER, (_whole, key: string) => values[key]);
}

export function passwordResetEmail(name: string, link: string): EmailContent {
  const values = {
    firstName: firstName(name),
    resetUrl: link,
    expiresInMinutes: String(API_CONTRACT.passwordReset.linkMinutes),
  };
  const escaped = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, escapeHtml(v)]),
  );
  return {
    subject: RESET_EMAIL_SUBJECT,
    htmlContent: fillTemplate(RESET_HTML, escaped),
    textContent: fillTemplate(RESET_TEXT, values),
  };
}
