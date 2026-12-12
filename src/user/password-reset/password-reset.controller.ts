import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { ForgotPasswordDto, ResetPasswordDto } from './password-reset.dto';
import { PasswordResetService } from './password-reset.service';

/** The fixed answer to every forgot request, whether or not the email has an account. */
export const RESET_REQUESTED_MESSAGE =
  'If that email has an account, a reset link is on its way.';

/**
 * FEAT-01a, no sign-in. Call through the FE BFF so the client IP is attested.
 * POST forgot {email} -> 202 {status, message}, always the same body.
 * POST reset {token, newPassword} -> 200 {status, data: {passwordChangedAt}},
 * 400 RESET_LINK_INVALID for any bad link, 400 class-validator messages for a bad password.
 */
@Controller('api/auth/password')
export class PasswordResetController {
  constructor(private readonly resets: PasswordResetService) {}

  @RateLimit('passwordForgot')
  @Post('forgot')
  @HttpCode(202)
  async forgot(@Body() dto: ForgotPasswordDto) {
    await this.resets.requestReset(dto.email);
    return { status: 'success' as const, message: RESET_REQUESTED_MESSAGE };
  }

  @RateLimit('passwordReset')
  @Post('reset')
  @HttpCode(200)
  async reset(@Body() dto: ResetPasswordDto) {
    return {
      status: 'success' as const,
      data: await this.resets.reset(dto.token, dto.newPassword),
    };
  }
}
