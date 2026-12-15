import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  escapeHtml,
  fillTemplate,
  firstName,
  passwordResetEmail,
  RESET_EMAIL_SUBJECT,
} from './password-reset-email';

const LINK =
  'https://app.example.com/reset-password#token=AbC_-123xYz_-456aBc_-789dEf_-012gHi_-345jKl_-678mNo_-901pQr';
const LINK_HTML = escapeHtml(LINK);

const template = (file: string) =>
  readFileSync(join(__dirname, 'templates', file), 'utf8');

describe('password reset email (FEAT-02a, Letter design FEAT-02b)', () => {
  it('keeps the design files unchanged', () => {
    // emails/letter/ in the Get It Done transactional emails canvas.
    const sha = (file: string) =>
      createHash('sha256').update(template(file)).digest('hex');
    expect(sha('reset-password.html')).toBe(
      'f7743d4696276a741b7329ccb0b7fd8483411b66b52e08826337f82d2e9d2207',
    );
    expect(sha('reset-password.txt')).toBe(
      'de4523986d66b0d0f8f3cc46f71483a54a4995b132639ef1b61c017731a1ed9b',
    );
  });

  it('fills every placeholder in both parts', () => {
    const e = passwordResetEmail('Ada Lovelace', LINK);
    expect(e.subject).toBe('Reset your Get It Done password');
    expect(e.subject).toBe(RESET_EMAIL_SUBJECT);
    for (const part of [e.htmlContent, e.textContent]) {
      expect(part).not.toContain('{{');
      expect(part).toContain('Hi Ada,');
      expect(part).toContain(
        'Someone asked to reset the password for your Get It Done account. The link works once and expires in 30 minutes.',
      );
    }
    for (const part of [e.htmlContent, e.textContent]) {
      expect(part).toContain(
        "If you didn't ask for this, ignore this email. Your password stays the same.",
      );
    }
    expect(e.textContent).toContain(`Set a new password:\n${LINK}\n`);
  });

  it('puts the link in all four places: Outlook button, button, raw link href and text', () => {
    const { htmlContent } = passwordResetEmail('Ada', LINK);
    expect(htmlContent.split(LINK_HTML)).toHaveLength(5);
    expect(htmlContent.match(new RegExp(`href="${LINK}"`, 'g'))).toHaveLength(
      3,
    );
    expect(htmlContent).toContain(`>${LINK}</a>`);
    expect(htmlContent.match(/>Set a new password</g)).toHaveLength(2);
  });

  it('green Letter look, dark mode, no images, tracking or remote resources', () => {
    const { htmlContent } = passwordResetEmail('Ada', LINK);
    expect(htmlContent).toContain('background-color:#247A3D');
    expect(htmlContent).toContain('@media (prefers-color-scheme: dark)');
    expect(htmlContent).not.toMatch(/<img|<script|<link|<iframe|url\(/i);
    expect(htmlContent).not.toMatch(/src=|@import|@font-face/i);
  });

  it('escapes the name for HTML and leaves the text part raw', () => {
    const e = passwordResetEmail('<script>alert("x")</script> Smith', LINK);
    expect(e.htmlContent).not.toContain('<script>');
    expect(e.htmlContent).toContain(
      'Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;,',
    );
    const amp = passwordResetEmail(`Tom&Jerry's`, LINK);
    expect(amp.htmlContent).toContain('Hi Tom&amp;Jerry&#39;s,');
    expect(amp.textContent).toContain(`Hi Tom&Jerry's,`);
  });

  it('a $ in a value is inserted as is', () => {
    const e = passwordResetEmail("$&$'Ada", LINK);
    expect(e.textContent).toContain("Hi $&$'Ada,");
  });

  it('fillTemplate replaces every occurrence and refuses a leftover', () => {
    expect(fillTemplate('{{a}} {{a}} {{b}}', { a: '1', b: '2' })).toBe('1 1 2');
    expect(() => fillTemplate('{{a}} {{c}}', { a: '1' })).toThrow(
      'unfilled placeholder',
    );
    expect(() => fillTemplate('{{a}} {{ b }}', { a: '1', b: '2' })).toThrow(
      'unfilled placeholder',
    );
    expect(() => fillTemplate('{{a}} {{b', { a: '1', b: '2' })).toThrow(
      'unfilled placeholder',
    );
  });

  it('fillTemplate checks the template, not the values (a {{ in a value is sent)', () => {
    expect(fillTemplate('Hi {{a}}', { a: '{{x}}' })).toBe('Hi {{x}}');
  });

  it('a name with {{ still renders both parts', () => {
    const e = passwordResetEmail('{{Ada}} Lovelace', LINK);
    expect(e.htmlContent).toContain('Hi {{Ada}},');
    expect(e.textContent).toContain('Hi {{Ada}},');
    expect(e.textContent).toContain(`Set a new password:\n${LINK}\n`);
  });

  it('escapeHtml covers & < > " and \'', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('firstName takes the first word, strips control characters, falls back', () => {
    expect(firstName('  Ada   Lovelace ')).toBe('Ada');
    expect(firstName('')).toBe('there');
    expect(firstName(null)).toBe('there');
    expect(firstName('A\u0007da\u0000')).toBe('Ada');
  });
});
