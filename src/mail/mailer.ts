/**
 * FEAT-02a: outgoing email. Callers depend on `Mailer` only; `MailModule` picks
 * `BrevoMailer` when BREVO_API_KEY and MAIL_FROM are set, otherwise `LogMailer`
 * (local development and tests).
 *
 * Never log a recipient address, a token or a link: `MailSendError` carries the
 * reason and HTTP status only.
 */
export interface MailMessage {
  to: string;
  subject: string;
  /** Plain-text body. Always sent, for clients that do not render HTML. */
  text: string;
  html: string;
}

export abstract class Mailer {
  /** Resolves once the provider accepted the message; rejects with `MailSendError`. */
  abstract send(message: MailMessage): Promise<void>;
}

export type MailFailure = 'http' | 'timeout' | 'network';

export class MailSendError extends Error {
  constructor(
    readonly reason: MailFailure,
    readonly status: number | null = null,
  ) {
    super(
      reason === 'http'
        ? `mail provider rejected the message (status ${status})`
        : `mail provider unreachable (${reason})`,
    );
    this.name = 'MailSendError';
  }
}

export const DEFAULT_MAIL_FROM_NAME = 'Get It Done';

export interface MailSettings {
  apiKey: string | undefined;
  fromEmail: string | undefined;
  fromName: string;
}

export function mailSettingsFrom(env: NodeJS.ProcessEnv): MailSettings {
  return {
    apiKey: env.BREVO_API_KEY || undefined,
    fromEmail: env.MAIL_FROM || undefined,
    fromName: env.MAIL_FROM_NAME || DEFAULT_MAIL_FROM_NAME,
  };
}
