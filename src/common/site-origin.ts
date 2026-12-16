/**
 * Browser origins the website runs on: FRONTEND_URL (default
 * http://localhost:3000) and the frontend's Vercel preview deployments, which
 * get a new host on every push. Shared by the HTTP CORS (app.setup.ts) and
 * the chat socket (chat/ws-origin.ts).
 *
 * Preview hosts are anchored to the Vercel team slug, so another team's
 * Vercel app can't match:
 *  - per deployment: get-it-done-<9 lower-case letters or digits>-laurences-projects-3074a96c.vercel.app
 *  - per branch:     get-it-done-fe-git-<branch slug>-laurences-projects-3074a96c.vercel.app
 *
 * The website calls the API with a Bearer token and `credentials: 'omit'`,
 * so no cookie crosses sites; an allowed origin only lets that page read the
 * responses it asked for with its own token.
 */
export const VERCEL_PREVIEW_ORIGIN =
  /^https:\/\/get-it-done-(?:[a-z0-9]{9}|fe-git-[a-z0-9]+(?:-[a-z0-9]+)*)-laurences-projects-3074a96c\.vercel\.app$/;

export function isVercelPreviewOrigin(origin: string): boolean {
  return VERCEL_PREVIEW_ORIGIN.test(origin);
}

/** True for FRONTEND_URL's origin or a Vercel preview origin. Missing, `null` or unparsable: false. */
export function isSiteOrigin(
  origin: string | undefined,
  frontendUrl: string = process.env.FRONTEND_URL || 'http://localhost:3000',
): boolean {
  if (!origin) return false;
  if (isVercelPreviewOrigin(origin)) return true;
  try {
    return new URL(origin).origin === new URL(frontendUrl).origin;
  } catch {
    return false;
  }
}
