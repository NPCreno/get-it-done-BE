import { bumpUsage } from 'src/analytics/usage';
import { Injectable, Logger } from '@nestjs/common';
import { mailConfig } from './mail-config';
import { EmailContent, passwordResetEmail } from './password-reset-email';
import { verifyEmail } from './verify-email';

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
export const MAIL_TIMEOUT_MS = 10_000;

/**
 * FEAT-02a: transactional email through Brevo's HTTP API: one HTTPS POST
 * with fetch, no SMTP and no mail library. The API key goes only into the
 * `api-key` header. Logs carry the status and Brevo's messageId only: never
 * the address, the name, the link, the body or the key.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  /** True when BREVO_API_KEY and MAIL_FROM_EMAIL are both set. */
  enabled(): boolean {
    return mailConfig().enabled;
  }

  /** Resolves true when Brevo accepted the message; never throws. */
  sendPasswordReset(to: string, name: string, link: string): Promise<boolean> {
    return this.send(
      to,
      name,
      () => passwordResetEmail(name, link),
      'password-reset',
      'reset',
    );
  }

  /** FEAT-13a: the email-confirmation link. Never throws. */
  sendEmailVerification(
    to: string,
    name: string,
    link: string,
  ): Promise<boolean> {
    return this.send(
      to,
      name,
      () => verifyEmail(name, link),
      'email-verification',
      'verify',
    );
  }

  /**
   * One POST to Brevo. `label` starts every log line (`reset email sent
   * status= messageId=`); `tag` is Brevo's tag for the message.
   */
  private async send(
    to: string,
    name: string,
    build: () => EmailContent,
    tag: string,
    label: string,
  ): Promise<boolean> {
    const config = mailConfig();
    if (!config.enabled) {
      this.logger.warn(`${label} email failed status=disabled`);
      return false;
    }
    const content = build();
    const headers: Record<string, string> = {
      'api-key': config.apiKey,
      accept: 'application/json',
      'content-type': 'application/json',
    };
    if (config.sandbox) headers['X-Sib-Sandbox'] = 'drop';
    const body = JSON.stringify({
      sender: { name: config.fromName, email: config.fromEmail },
      to: [{ email: to, name }],
      subject: content.subject,
      htmlContent: content.htmlContent,
      textContent: content.textContent,
      tags: [tag],
    });

    let res: Response;
    try {
      res = await fetch(BREVO_SEND_URL, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      });
    } catch (error) {
      // AbortSignal.timeout rejects with a DOMException named TimeoutError.
      const errName = (error as { name?: unknown } | null)?.name;
      const timedOut = errName === 'TimeoutError' || errName === 'AbortError';
      this.logger.warn(
        `${label} email failed status=${timedOut ? 'timeout' : 'network'}`,
      );
      this.countEmail(label, false);
      return false;
    }
    if (!res.ok) {
      this.logger.warn(`${label} email failed status=${res.status}`);
      this.countEmail(label, false);
      return false;
    }
    const messageId = await this.messageIdOf(res);
    this.logger.log(
      `${label} email sent status=${res.status} messageId=${messageId}`,
    );
    this.countEmail(label, true);
    return true;
  }

  /** ANL-01: per-kind sent/failed counts for analytics Health. */
  private countEmail(label: string, sent: boolean): void {
    if (label !== 'verify' && label !== 'reset') return;
    bumpUsage(`email_${sent ? 'sent' : 'failed'}_${label}`);
  }

  /** Brevo answers {messageId} (or {messageIds} in sandbox); else "none". */
  private async messageIdOf(res: Response): Promise<string> {
    try {
      const data = (await res.json()) as {
        messageId?: unknown;
        messageIds?: unknown;
      };
      const id = Array.isArray(data?.messageIds)
        ? (data.messageIds as unknown[])[0]
        : data?.messageId;
      // A messageId looks like <...@smtp-relay.mailin.fr>; keep it short and printable.
      return typeof id === 'string' && /^[\x21-\x7e]{1,200}$/.test(id)
        ? id
        : 'none';
    } catch {
      return 'none';
    }
  }
}
