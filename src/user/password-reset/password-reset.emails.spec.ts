import { readFileSync } from 'fs';
import { join } from 'path';
import { fill } from 'src/mail/templates';
import {
  CHANGED_SUBJECT,
  firstName,
  formatChangedAt,
  passwordChangedEmail,
  RESET_SUBJECT,
  resetPasswordEmail,
} from './password-reset.emails';

const LONG_URL =
  'https://get-it-done-fe.vercel.app/reset-password#token=gid_prt_AbCdEfGhIj_' +
  'x'.repeat(40) +
  '-_z';

describe('password reset emails (FEAT-01a, Letter templates)', () => {
  it('E1 reset: subject, every {{resetUrl}} filled, expiry, nothing left', () => {
    const m = resetPasswordEmail('a@example.com', 'Rence Dev', LONG_URL);
    expect(m.subject).toBe(RESET_SUBJECT);
    expect(m.to).toBe('a@example.com');
    // the design puts the link in 4 places in the HTML (Outlook button, button, raw href, raw text)
    expect(m.html.split(LONG_URL).length - 1).toBe(4);
    expect(m.text).toContain(LONG_URL);
    for (const body of [m.html, m.text]) {
      expect(body).toContain('Hi Rence,');
      expect(body).toContain('expires in 30 minutes');
      expect(body).not.toContain('{{');
    }
  });

  it('E2 HTML escapes values; the text part does not', () => {
    const m = resetPasswordEmail('a@example.com', '<b>&x', LONG_URL);
    expect(m.html).toContain('Hi &lt;b&gt;&amp;x,');
    expect(m.html).not.toContain('<b>&x');
    expect(m.text).toContain('Hi <b>&x,');
  });

  it('E3 changed: subject, forgot link, formatted time, no token', () => {
    const at = new Date('2026-12-13T07:04:00Z');
    const m = passwordChangedEmail(
      'a@example.com',
      'Rence',
      at,
      'Asia/Manila',
      'https://app.example.com/',
    );
    expect(m.subject).toBe(CHANGED_SUBJECT);
    for (const body of [m.html, m.text]) {
      expect(body).toContain('https://app.example.com/forgot-password');
      expect(body).toContain('13 Dec 2026, 3:04 pm');
      expect(body).not.toContain('{{');
      expect(body).not.toContain('gid_prt_');
    }
  });

  it('E4 time zone: none or invalid falls back to UTC, labelled', () => {
    const at = new Date('2026-12-13T07:04:00Z');
    expect(formatChangedAt(at, null)).toBe('13 Dec 2026, 7:04 am UTC');
    expect(formatChangedAt(at, 'Not/AZone')).toBe('13 Dec 2026, 7:04 am UTC');
  });

  it('E5 first name falls back to "there"', () => {
    expect(firstName('  ')).toBe('there');
    expect(firstName(null)).toBe('there');
    expect(firstName('Laurence D')).toBe('Laurence');
  });

  it('E6 fill refuses a missing value and a leftover {{', () => {
    expect(() => fill('Hi {{firstName}}', {}, 'text')).toThrow(
      'no value for {{firstName}}',
    );
    expect(() => fill('Hi {{ firstName }}', {}, 'text')).toThrow('unfilled');
  });

  it('E7 the shipped templates are the designed files, unmodified placeholders only', () => {
    const dir = join(__dirname, '..', '..', 'mail', 'templates', 'letter');
    const names = (f: string) =>
      [...readFileSync(join(dir, f), 'utf8').matchAll(/\{\{(\w+)\}\}/g)]
        .map((x) => x[1])
        .sort();
    expect([...new Set(names('reset-password.html'))]).toEqual([
      'expiresInMinutes',
      'firstName',
      'resetUrl',
    ]);
    expect([...new Set(names('reset-password.txt'))]).toEqual([
      'expiresInMinutes',
      'firstName',
      'resetUrl',
    ]);
    expect([...new Set(names('password-changed.html'))]).toEqual([
      'changedAt',
      'firstName',
      'forgotPasswordUrl',
    ]);
    expect([...new Set(names('password-changed.txt'))]).toEqual([
      'changedAt',
      'firstName',
      'forgotPasswordUrl',
    ]);
  });
});
