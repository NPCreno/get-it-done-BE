import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import {
  PasswordResetService,
  RESET_REQUESTED,
} from './password-reset.service';
import {
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
} from './dto/password-reset.dto';

/**
 * FEAT-02a: password reset by email link, public. Request and confirm are
 * reached only through the FE server routes, which attest the client IP
 * (X-Internal-Secret + X-Client-IP) like signup and recover, so the
 * `resetRequest` and `resetConfirm` limits are per client.
 */
@Controller('api/auth/password-reset')
export class PasswordResetController {
  constructor(private readonly reset: PasswordResetService) {}

  @Get()
  status() {
    return {
      status: 'success' as const,
      data: { emailEnabled: this.reset.emailEnabled() },
    };
  }

  @RateLimit('resetRequest')
  @Post('request')
  @HttpCode(202)
  request(@Body() dto: PasswordResetRequestDto) {
    this.reset.request(dto.email);
    return { status: 'success' as const, message: RESET_REQUESTED };
  }

  @RateLimit('resetConfirm')
  @Post('confirm')
  @HttpCode(200)
  async confirm(@Body() dto: PasswordResetConfirmDto) {
    await this.reset.confirm(dto.token, dto.newPassword);
    return { status: 'success' as const, data: {} };
  }
}
