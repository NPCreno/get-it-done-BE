import { isSiteOrigin, isVercelPreviewOrigin } from './site-origin';

const TEAM = 'laurences-projects-3074a96c.vercel.app';

describe('isSiteOrigin (OPS-08 preview CORS)', () => {
  const fe = 'https://app.example.com';

  it('accepts FRONTEND_URL and the frontend Vercel previews', () => {
    for (const o of [
      'https://app.example.com',
      `https://get-it-done-7vcj1e7e6-${TEAM}`,
      `https://get-it-done-12621edit-${TEAM}`,
      `https://get-it-done-fe-git-staging-${TEAM}`,
      `https://get-it-done-fe-git-fe-feat-1-c8626f-${TEAM}`,
    ]) {
      expect([o, isSiteOrigin(o, fe)]).toEqual([o, true]);
    }
  });

  it('refuses everything else', () => {
    for (const o of [
      undefined,
      '',
      'null',
      'http://app.example.com',
      'https://evil.example.com',
      // wrong scheme, port, path or trailing junk
      `http://get-it-done-7vcj1e7e6-${TEAM}`,
      `https://get-it-done-7vcj1e7e6-${TEAM}:8443`,
      `https://get-it-done-7vcj1e7e6-${TEAM}/`,
      `https://get-it-done-7vcj1e7e6-${TEAM}.attacker.com`,
      `https://evil-${TEAM}`,
      `https://evil.get-it-done-7vcj1e7e6-${TEAM}`,
      // another team, another project, the bare team domain
      'https://get-it-done-7vcj1e7e6-someone-else.vercel.app',
      'https://other-app-7vcj1e7e6-laurences-projects-3074a96c.vercel.app',
      `https://${TEAM}`,
      // hash form is exactly 9 lower-case letters or digits
      `https://get-it-done-7vcj1e7e-${TEAM}`,
      `https://get-it-done-7vcj1e7e6x-${TEAM}`,
      `https://get-it-done-7VCJ1E7E6-${TEAM}`,
      `https://get-it-done-evil-site-${TEAM}`,
      // branch form needs a slug
      `https://get-it-done-fe-git--${TEAM}`,
      `https://get-it-done-fe-git-${TEAM}`,
    ]) {
      expect([o, isSiteOrigin(o, fe)]).toEqual([o, false]);
    }
  });

  it('defaults FRONTEND_URL to http://localhost:3000', () => {
    const prev = process.env.FRONTEND_URL;
    delete process.env.FRONTEND_URL;
    try {
      expect(isSiteOrigin('http://localhost:3000')).toBe(true);
      expect(isSiteOrigin('http://localhost:3001')).toBe(false);
    } finally {
      if (prev !== undefined) process.env.FRONTEND_URL = prev;
    }
  });

  it('isVercelPreviewOrigin does not accept FRONTEND_URL by itself', () => {
    expect(isVercelPreviewOrigin('https://app.example.com')).toBe(false);
  });
});
