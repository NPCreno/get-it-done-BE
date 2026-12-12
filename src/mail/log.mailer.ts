import { Logger } from '@nestjs/common';
import { Mailer, MailMessage } from './mailer';

/**
 * Local development and tests: nothing is sent. Outside tests the plain-text
 * body is logged so a developer can follow a reset link locally. Never used in
 * production: env validation requires BREVO_API_KEY and MAIL_FROM there.
 */
export class LogMailer extends Mailer {
  private readonly logger = new Logger('mail');
  /** Messages "sent" so far, newest last. Tests read this. */
  readonly sent: MailMessage[] = [];

  constructor(private readonly quiet = process.env.NODE_ENV === 'test') {
    super();
  }

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    if (!this.quiet) {
      this.logger.log(
        `[not sent: no BREVO_API_KEY] "${message.subject}"\n${message.text}`,
      );
    }
    return Promise.resolve();
  }
}
