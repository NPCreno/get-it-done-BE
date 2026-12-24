import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import {
  EmailVerificationService,
  VERIFY_ALREADY,
  VERIFY_CAPPED,
  VERIFY_SENT,
} from './email-verification.service';
import { VerifyEmailDto } from './dto/email-verification.dto';

/**
 * FEAT-13a: the signed-in user's email confirmation (status, resend).
 * Always the token's user; no id in the path.
 */
@Controller('api/users/me/email-verification')
@UseGuards(AuthorizeGuard)
export class AccountEmailVerificationController {
  constructor(private readonly verification: EmailVerificationService) {}

  @Get()
  async status(@AuthUserId() userId: string) {
    return {
      status: 'success' as const,
      data: await this.verification.status(userId),
    };
  }

  /**
   * 202 {message, data: {alreadyVerified}}; 429 + Retry-After at the
   * hourly cap (the header is set before the throw, like AuthThrottlerGuard).
   */
  @RateLimit('verifyResend')
  @Post('resend')
  @HttpCode(202)
  async resend(
    @AuthUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.verification.resend(userId);
    if (result.kind === 'capped') {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new HttpException(VERIFY_CAPPED, HttpStatus.TOO_MANY_REQUESTS);
    }
    const alreadyVerified = result.kind === 'alreadyVerified';
    return {
      status: 'success' as const,
      message: alreadyVerified ? VERIFY_ALREADY : VERIFY_SENT,
      data: { alreadyVerified },
    };
  }
}

/**
 * FEAT-13a: the link's landing page posts the token here. Public (the link
 * may be opened on another device), reached through the FE server route
 * with the attested client IP, so `verifyConfirm` is per client.
 */
@Controller('api/auth/verify-email')
export class VerifyEmailController {
  constructor(private readonly verification: EmailVerificationService) {}

  @RateLimit('verifyConfirm')
  @Post()
  @HttpCode(200)
  async confirm(@Body() dto: VerifyEmailDto) {
    return {
      status: 'success' as const,
      data: await this.verification.confirm(dto.token),
    };
  }
}
