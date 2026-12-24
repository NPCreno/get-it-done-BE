import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { hasValidInternalSecret } from '../client-ip';

/**
 * OPS-11: lets through only the FE server (X-Internal-Secret equal to
 * INTERNAL_API_SECRET; refused when the secret is not set). A guard runs
 * before the validation pipe, so a caller without it learns nothing about
 * the body rules.
 */
@Injectable()
export class InternalSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (!hasValidInternalSecret(req))
      throw new ForbiddenException('Internal route.');
    return true;
  }
}
