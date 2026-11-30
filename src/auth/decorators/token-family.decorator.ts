import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthenticatedRequest } from '../Interfaces/authenticatedRequest';

/**
 * R4a: the refresh family (login session) the access token was issued for,
 * or undefined for a token issued before R4a.
 */
export const TokenFamily = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const family = ctx.switchToHttp().getRequest<AuthenticatedRequest>()
      .user.family;
    return typeof family === 'string' && family !== '' ? family : undefined;
  },
);
