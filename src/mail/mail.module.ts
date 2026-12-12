import { Global, Logger, Module } from '@nestjs/common';
import { BrevoMailer } from './brevo.mailer';
import { LogMailer } from './log.mailer';
import { Mailer, mailSettingsFrom } from './mailer';

/** The real sender needs both BREVO_API_KEY and MAIL_FROM; see `mailer.ts`. */
export function createMailer(env: NodeJS.ProcessEnv = process.env): Mailer {
  const s = mailSettingsFrom(env);
  if (s.apiKey && s.fromEmail) {
    return new BrevoMailer(s.apiKey, { email: s.fromEmail, name: s.fromName });
  }
  return new LogMailer();
}

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      useFactory: (): Mailer => {
        const mailer = createMailer();
        new Logger('mail').log(
          mailer instanceof BrevoMailer
            ? 'sending through Brevo'
            : 'log only (BREVO_API_KEY or MAIL_FROM not set)',
        );
        return mailer;
      },
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
