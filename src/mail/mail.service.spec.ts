import { Logger } from '@nestjs/common';
import { BREVO_SEND_URL, MailService, MAIL_TIMEOUT_MS } from './mail.service';
import { mailConfig } from './mail-config';

// Never a real key: a fixed test value checked only against the mocked fetch.
const KEY = 'test-only-brevo-key-0000';
const TO = 'person@example.com';
const NAME = 'Ada Lovelace';
const LINK = 'https://app.example.com/reset-password#token=SECRETTOKEN_abc';
const ENV_KEYS = [
  'BREVO_API_KEY',
  'MAIL_FROM_EMAIL',
  'MAIL_FROM_NAME',
  'BREVO_SANDBOX',
] as const;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('MailService (FEAT-02a)', () => {
  const saved: Record<string, string | undefined> = {};
  let fetchMock: jest.SpyInstance;
  let logs: string[];

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.BREVO_API_KEY = KEY;
    process.env.MAIL_FROM_EMAIL = 'sender@example.com';
    delete process.env.MAIL_FROM_NAME;
    delete process.env.BREVO_SANDBOX;
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(201, { messageId: '<m1@relay.test>' }));
    logs = [];
    for (const level of ['log', 'warn', 'error', 'debug'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logs.push(args.map(String).join(' '));
        });
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    jest.restoreAllMocks();
  });

  const expectNothingSensitiveLogged = () => {
    const all = logs.join('\n');
    for (const secret of [KEY, TO, NAME, 'Ada', LINK, 'SECRETTOKEN'])
      expect(all).not.toContain(secret);
  };

  it('posts one request to Brevo with the headers and body', async () => {
    expect(await new MailService().sendPasswordReset(TO, NAME, LINK)).toBe(
      true,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(url).toBe(BREVO_SEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'api-key': KEY,
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(
      ['sender', 'to', 'subject', 'htmlContent', 'textContent', 'tags'].sort(),
    );
    expect(body.sender).toEqual({
      name: 'Get It Done',
      email: 'sender@example.com',
    });
    expect(body.to).toEqual([{ email: TO, name: NAME }]);
    expect(body.subject).toBe('Reset your Get It Done password');
    expect(body.tags).toEqual(['password-reset']);
    expect(body.htmlContent).toContain(LINK);
    expect(body.textContent).toContain(LINK);
    expect(logs).toEqual([
      'reset email sent status=201 messageId=<m1@relay.test>',
    ]);
    expectNothingSensitiveLogged();
  });

  it('uses MAIL_FROM_NAME when set', async () => {
    process.env.MAIL_FROM_NAME = 'Team GID';
    await new MailService().sendPasswordReset(TO, NAME, LINK);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
    );
    expect(body.sender.name).toBe('Team GID');
  });

  it('adds X-Sib-Sandbox: drop only when BREVO_SANDBOX=true', async () => {
    process.env.BREVO_SANDBOX = 'true';
    fetchMock.mockResolvedValueOnce(
      jsonResponse(201, { messageIds: ['<s1@relay.test>'] }),
    );
    await new MailService().sendPasswordReset(TO, NAME, LINK);
    const headers = (fetchMock.mock.calls[0] as [string, RequestInit])[1]
      .headers as Record<string, string>;
    expect(headers['X-Sib-Sandbox']).toBe('drop');
    expect(logs).toEqual([
      'reset email sent status=201 messageId=<s1@relay.test>',
    ]);

    process.env.BREVO_SANDBOX = 'yes';
    await new MailService().sendPasswordReset(TO, NAME, LINK);
    const second = (fetchMock.mock.calls[1] as [string, RequestInit])[1]
      .headers as Record<string, string>;
    expect(second['X-Sib-Sandbox']).toBeUndefined();
  });

  it('times out after 10 s with AbortSignal.timeout', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    fetchMock.mockRejectedValueOnce(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );
    expect(await new MailService().sendPasswordReset(TO, NAME, LINK)).toBe(
      false,
    );
    expect(timeout).toHaveBeenCalledWith(MAIL_TIMEOUT_MS);
    expect(MAIL_TIMEOUT_MS).toBe(10_000);
    expect(logs).toEqual(['reset email failed status=timeout']);
    expectNothingSensitiveLogged();
  });

  it('a Brevo error logs the status only and resolves false', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, {
        code: 'unauthorized',
        message: `Key not found ${KEY} for ${TO}`,
      }),
    );
    expect(await new MailService().sendPasswordReset(TO, NAME, LINK)).toBe(
      false,
    );
    expect(logs).toEqual(['reset email failed status=401']);
    expectNothingSensitiveLogged();
  });

  it('a network error logs no message and resolves false', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError(`fetch failed ${KEY}`));
    expect(await new MailService().sendPasswordReset(TO, NAME, LINK)).toBe(
      false,
    );
    expect(logs).toEqual(['reset email failed status=network']);
    expectNothingSensitiveLogged();
  });

  it('an odd messageId is not logged', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(201, { messageId: `${TO}\nforged line` }),
    );
    await new MailService().sendPasswordReset(TO, NAME, LINK);
    expect(logs).toEqual(['reset email sent status=201 messageId=none']);
  });

  it('sends nothing when email is off', async () => {
    delete process.env.MAIL_FROM_EMAIL;
    const s = new MailService();
    expect(s.enabled()).toBe(false);
    expect(await s.sendPasswordReset(TO, NAME, LINK)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('mailConfig (FEAT-02a)', () => {
  it('is on only with both BREVO_API_KEY and MAIL_FROM_EMAIL', () => {
    expect(mailConfig({}).enabled).toBe(false);
    expect(mailConfig({ BREVO_API_KEY: 'k' }).enabled).toBe(false);
    expect(mailConfig({ MAIL_FROM_EMAIL: 'a@b.co' }).enabled).toBe(false);
    expect(
      mailConfig({ BREVO_API_KEY: '  ', MAIL_FROM_EMAIL: 'a@b.co' }).enabled,
    ).toBe(false);
    const on = mailConfig({ BREVO_API_KEY: 'k', MAIL_FROM_EMAIL: 'a@b.co' });
    expect(on).toEqual({
      enabled: true,
      apiKey: 'k',
      fromEmail: 'a@b.co',
      fromName: 'Get It Done',
      sandbox: false,
    });
    expect(mailConfig({ BREVO_SANDBOX: 'true' }).sandbox).toBe(true);
    expect(mailConfig({ MAIL_FROM_NAME: ' ' }).fromName).toBe('Get It Done');
  });
});
