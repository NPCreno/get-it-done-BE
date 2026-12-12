import { BrevoMailer } from './brevo.mailer';
import { LogMailer } from './log.mailer';
import { createMailer } from './mail.module';
import { DEFAULT_MAIL_FROM_NAME, mailSettingsFrom } from './mailer';

describe('createMailer', () => {
  it('M5 key and sender: Brevo', () => {
    expect(
      createMailer({ BREVO_API_KEY: 'xkeysib-k', MAIL_FROM: 'a@example.com' }),
    ).toBeInstanceOf(BrevoMailer);
  });

  it.each([
    [{}],
    [{ BREVO_API_KEY: 'xkeysib-k' }],
    [{ MAIL_FROM: 'a@example.com' }],
  ])('M6 missing key or sender: log only (%j)', (env) => {
    expect(createMailer(env)).toBeInstanceOf(LogMailer);
  });

  it('M7 sender name defaults to Get It Done', () => {
    expect(mailSettingsFrom({}).fromName).toBe(DEFAULT_MAIL_FROM_NAME);
    expect(mailSettingsFrom({ MAIL_FROM_NAME: 'Other' }).fromName).toBe(
      'Other',
    );
  });
});

describe('LogMailer', () => {
  it('M8 records messages and sends nothing', async () => {
    const mailer = new LogMailer(true);
    await mailer.send({
      to: 'a@example.com',
      subject: 's',
      text: 't',
      html: 'h',
    });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].subject).toBe('s');
  });
});
