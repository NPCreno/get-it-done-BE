import { BREVO_SEND_URL, BrevoMailer, FetchLike } from './brevo.mailer';
import { MailSendError } from './mailer';

const KEY = 'xkeysib-test-key';
const FROM = { email: 'sender@example.com', name: 'Get It Done' };
const MSG = {
  to: 'person@example.com',
  subject: 'Reset your password',
  text: 'plain body',
  html: '<p>html body</p>',
};

const answer = (status: number): Response =>
  new Response(
    status === 201
      ? '{"messageId":"<id>"}'
      : '{"message":"person@example.com is bad"}',
    {
      status,
    },
  );

describe('BrevoMailer', () => {
  it('M1 posts the transactional payload with the api-key header', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn: FetchLike = (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(answer(201));
    };
    await new BrevoMailer(KEY, FROM, fetchFn).send(MSG);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(BREVO_SEND_URL);
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>)['api-key']).toBe(
      KEY,
    );
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      sender: FROM,
      to: [{ email: MSG.to }],
      subject: MSG.subject,
      textContent: MSG.text,
      htmlContent: MSG.html,
    });
  });

  it('M2 a non-2xx is an http MailSendError that never carries the recipient', async () => {
    const mailer = new BrevoMailer(KEY, FROM, () =>
      Promise.resolve(answer(400)),
    );
    const error = await mailer.send(MSG).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailSendError);
    expect(error).toMatchObject({ reason: 'http', status: 400 });
    expect(String((error as Error).message)).not.toContain(MSG.to);
    expect(String((error as Error).message)).not.toContain(KEY);
  });

  it('M3 a thrown fetch is a network MailSendError', async () => {
    const mailer = new BrevoMailer(KEY, FROM, () =>
      Promise.reject(new Error('ECONNRESET')),
    );
    await expect(mailer.send(MSG)).rejects.toMatchObject({
      reason: 'network',
      status: null,
    });
  });

  it('M4 a slow provider is a timeout MailSendError', async () => {
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      });
    const mailer = new BrevoMailer(KEY, FROM, hanging, 20);
    await expect(mailer.send(MSG)).rejects.toMatchObject({ reason: 'timeout' });
  });
});
