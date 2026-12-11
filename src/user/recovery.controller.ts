import { Body, Controller, HttpCode, Post, UseFilters } from '@nestjs/common';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { LoginLockedFilter } from 'src/auth/rate-limit/login-locked.filter';
import { RecoveryCodesService } from './recovery-codes.service';
import { RecoverDto } from './dto/recovery.dto';

/**
 * FEAT-12a: POST /api/auth/recover, public. Reached only through the FE
 * server route, which attests the client IP (X-Internal-Secret +
 * X-Client-IP) like signup, so the `recover` rate limit is per client. The
 * per-identifier lockout answers 429 with Retry-After (LoginLockedFilter).
 */
@Controller('api/auth')
export class RecoveryController {
  constructor(private readonly recovery: RecoveryCodesService) {}

  @RateLimit('recover')
  @UseFilters(LoginLockedFilter)
  @Post('recover')
  @HttpCode(200)
  async recover(@Body() dto: RecoverDto) {
    return {
      status: 'success' as const,
      data: await this.recovery.recover(dto),
    };
  }
}
