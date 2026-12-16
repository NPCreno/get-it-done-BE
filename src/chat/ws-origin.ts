import { isSiteOrigin } from '../common/site-origin';

/**
 * The chat socket accepts only the website's origins: FRONTEND_URL (default
 * http://localhost:3000, the same as CORS) and the frontend's Vercel preview
 * deployments (common/site-origin.ts). A missing or unparsable Origin is
 * refused.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  frontendUrl: string = process.env.FRONTEND_URL || 'http://localhost:3000',
): boolean {
  return isSiteOrigin(origin, frontendUrl);
}
