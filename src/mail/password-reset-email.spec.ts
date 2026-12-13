import {
  escapeHtml,
  firstName,
  passwordResetEmail,
  RESET_EMAIL_SUBJECT,
} from './password-reset-email';

const LINK = 'https://app.example.com/reset-password#token=AbC_-123';

describe('password reset email (FEAT-02a)', () => {
  it('has the subject, both parts and every line', () => {
    const e = passwordResetEmail('Ada Lovelace', LINK);
    expect(e.subject).toBe('Reset your Get It Done password');
    expect(e.subject).toBe(RESET_EMAIL_SUBJECT);
    for (const part of [e.htmlContent, e.textContent]) {
      expect(part).toContain('Hi Ada,');
      expect(part).toContain(
        'Someone asked to reset the password for your Get It Done account.',
      );
      expect(part).toContain('The link works once and expires in 30 minutes.');
      expect(part).toContain(LINK);
    }
    expect(e.htmlContent).toContain(
      'Didn&#39;t ask? Ignore this email. Your password stays the same.',
    );
    expect(e.textContent).toContain(
      "Didn't ask? Ignore this email. Your password stays the same.",
    );
    expect(e.htmlContent).toContain('>Set a new password</a>');
    expect(e.htmlContent.match(new RegExp(`href="${LINK}"`, 'g'))).toHaveLength(
      2,
    );
    expect(e.textContent).toContain('Set a new password:');
  });

  it('no images, no tracking pixel, no remote resources', () => {
    const { htmlContent } = passwordResetEmail('Ada', LINK);
    expect(htmlContent).not.toMatch(/<img|<script|<link|<iframe|url\(/i);
    expect(htmlContent).not.toMatch(/src=/i);
  });

  it('escapes the name for HTML', () => {
    const e = passwordResetEmail('<script>alert("x")</script> Smith', LINK);
    expect(e.htmlContent).not.toContain('<script>');
    expect(e.htmlContent).toContain(
      'Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;,',
    );
    const amp = passwordResetEmail(`Tom&Jerry's`, LINK);
    expect(amp.htmlContent).toContain('Hi Tom&amp;Jerry&#39;s,');
    expect(amp.textContent).toContain(`Hi Tom&Jerry's,`);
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
