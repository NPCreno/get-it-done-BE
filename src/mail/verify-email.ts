import { readFileSync } from 'fs';
import { join } from 'path';
import { API_CONTRACT } from 'src/common/api-contract';
import {
  EmailContent,
  escapeHtml,
  fillTemplate,
  firstName,
} from './password-reset-email';

/**
 * FEAT-13a: the email-confirmation email, in the same "Letter" design as
 * the reset email (FEAT-02b): `templates/verify-email.{html,txt}` are the
 * reset files with the copy changed, filled the same way (HTML-escaped in
 * the HTML part, raw in the text part). A test pins their sha256.
 */
export const VERIFY_EMAIL_SUBJECT = 'Confirm your Get It Done email';

const TEMPLATES = join(__dirname, 'templates');
const VERIFY_HTML = readFileSync(join(TEMPLATES, 'verify-email.html'), 'utf8');
const VERIFY_TEXT = readFileSync(join(TEMPLATES, 'verify-email.txt'), 'utf8');

export function verifyEmail(name: string, link: string): EmailContent {
  const values = {
    firstName: firstName(name),
    verifyUrl: link,
    expiresInHours: String(API_CONTRACT.emailVerification.linkHours),
  };
  const escaped = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, escapeHtml(v)]),
  );
  return {
    subject: VERIFY_EMAIL_SUBJECT,
    htmlContent: fillTemplate(VERIFY_HTML, escaped),
    textContent: fillTemplate(VERIFY_TEXT, values),
  };
}
