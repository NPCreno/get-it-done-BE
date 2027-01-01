import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { AuthThrottlerGuard } from './auth-throttler.guard';

export const RATE_LIMIT_GROUP = 'rate-limit:group';
export type RateLimitGroup =
  | 'login'
  | 'refresh'
  | 'logout'
  | 'signup'
  | 'chatMessage'
  | 'taskComment'
  | 'taskFile'
  | 'chatMember'
  | 'tokenCreate'
  | 'mcp'
  | 'oauthRegister'
  | 'oauthToken'
  | 'oauthAuthorize'
  | 'accountPassword'
  | 'recover'
  | 'resetRequest'
  | 'resetConfirm'
  | 'verifyResend'
  | 'verifyConfirm'
  | 'socialStart'
  | 'socialCallback'
  | 'socialLink'
  | 'feedback';

/** The only way a route is rate limited: there is no global guard. */
export const RateLimit = (group: RateLimitGroup) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT_GROUP, group),
    UseGuards(AuthThrottlerGuard),
  );
