/**
 * FEAT-02a: mail settings, read from the environment on every call (so a
 * test can switch email on and off). Email is on only when BREVO_API_KEY
 * and MAIL_FROM_EMAIL are both set. Never log or return the key outside
 * MailService.
 */
export interface MailConfig {
  enabled: boolean;
  apiKey: string;
  fromEmail: string;
  fromName: string;
  /** BREVO_SANDBOX=true: Brevo validates the request and sends nothing. */
  sandbox: boolean;
}

export const DEFAULT_MAIL_FROM_NAME = 'Get It Done';

export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const apiKey = env.BREVO_API_KEY?.trim() ?? '';
  const fromEmail = env.MAIL_FROM_EMAIL?.trim() ?? '';
  const fromName = env.MAIL_FROM_NAME?.trim() || DEFAULT_MAIL_FROM_NAME;
  return {
    enabled: apiKey !== '' && fromEmail !== '',
    apiKey,
    fromEmail,
    fromName,
    sandbox: env.BREVO_SANDBOX === 'true',
  };
}
