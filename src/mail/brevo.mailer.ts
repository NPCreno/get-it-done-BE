import { Mailer, MailMessage, MailSendError } from './mailer';

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
export const BREVO_TIMEOUT_MS = 10_000;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Sends through Brevo's transactional API (`POST /v3/smtp/email`) with plain
 * fetch, no SDK. Any 2xx is success (Brevo answers 201 with a messageId).
 * The response body is never put into an error or a log: it can echo the
 * recipient.
 */
export class BrevoMailer extends Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: { email: string; name: string },
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
    private readonly timeoutMs: number = BREVO_TIMEOUT_MS,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(BREVO_SEND_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': this.apiKey,
        },
        body: JSON.stringify({
          sender: { email: this.from.email, name: this.from.name },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          htmlContent: message.html,
        }),
        signal: controller.signal,
      });
    } catch {
      throw new MailSendError(
        controller.signal.aborted ? 'timeout' : 'network',
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new MailSendError('http', res.status);
  }
}
