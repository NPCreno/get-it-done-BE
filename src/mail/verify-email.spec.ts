import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { escapeHtml } from './password-reset-email';
import { VERIFY_EMAIL_SUBJECT, verifyEmail } from './verify-email';

const LINK =
  'https://app.example.com/verify-email#token=AbC_-123xYz_-456aBc_-789dEf_-012gHi_-345jKl_';
const LINK_HTML = escapeHtml(LINK);
const template = (file: string) =>
  readFileSync(join(__dirname, 'templates', file), 'utf8');

describe('email verification email (FEAT-13a, Letter design)', () => {
  it('keeps the template files unchanged', () => {
    const sha = (file: string) =>
      createHash('sha256').update(template(file)).digest('hex');
    expect(sha('verify-email.html')).toBe(
      'd9a47c4b4af2ef754228b31e067b8bd15bd9315bf44cf0829c06c93e4508fb93',
    );
    expect(sha('verify-email.txt')).toBe(
      '8bd48f8220b9f78b3c0b56f00d0a99d2923ff4e7cd85a02aa70e136c91638fb5',
    );
  });

  it('fills every placeholder in both parts', () => {
    const e = verifyEmail('Ada Lovelace', LINK);
    expect(e.subject).toBe('Confirm your Get It Done email');
    expect(e.subject).toBe(VERIFY_EMAIL_SUBJECT);
    for (const part of [e.htmlContent, e.textContent]) {
      expect(part).not.toContain('{{');
      expect(part).toContain('Hi Ada,');
      expect(part).toContain('The link works once and expires in 24 hours.');
      expect(part).toContain(
        "If you didn't sign up for Get It Done, ignore this email.",
      );
      expect(part).not.toMatch(/password/i);
    }
    expect(e.textContent).toContain(`Confirm your email:\n${LINK}\n`);
  });

  it('puts the link in all four places and labels the button', () => {
    const { htmlContent } = verifyEmail('Ada', LINK);
    expect(htmlContent.split(LINK_HTML)).toHaveLength(5);
    expect(htmlContent.match(/>Confirm my email</g)).toHaveLength(2);
    expect(htmlContent).toContain(
      '<title>Confirm your Get It Done email</title>',
    );
  });

  it('green Letter look, no images, tracking or remote resources', () => {
    const { htmlContent } = verifyEmail('Ada', LINK);
    expect(htmlContent).toContain('background-color:#247A3D');
    expect(htmlContent).toContain('@media (prefers-color-scheme: dark)');
    expect(htmlContent).not.toMatch(/<img|<script|<link|<iframe|url\(/i);
    expect(htmlContent).not.toMatch(/src=|@import|@font-face/i);
  });

  it('escapes the name for HTML and leaves the text part raw', () => {
    const e = verifyEmail(`Tom&Jerry's`, LINK);
    expect(e.htmlContent).toContain('Hi Tom&amp;Jerry&#39;s,');
    expect(e.textContent).toContain(`Hi Tom&Jerry's,`);
  });
});
