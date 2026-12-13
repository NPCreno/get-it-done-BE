import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { API_CONTRACT } from 'src/common/api-contract';
import { RESET_TOKEN_PATTERN } from 'src/auth/reset-token';
import { trimString } from '../identifier';

const { limits, patterns, passwordReset } = API_CONTRACT;

/** POST /api/auth/password-reset/request (FEAT-02a, public). Trimmed; case is ignored. */
export class PasswordResetRequestDto {
  @Transform(trimString)
  @IsString()
  @MaxLength(passwordReset.emailMax)
  @IsEmail()
  email!: string;
}

/**
 * POST /api/auth/password-reset/confirm (FEAT-02a, public). `token` is the
 * base64url string from the link's #fragment; `newPassword` follows the
 * signup rules.
 */
export class PasswordResetConfirmDto {
  @IsString()
  @MinLength(1)
  @MaxLength(passwordReset.tokenMax)
  @Matches(RESET_TOKEN_PATTERN, { message: 'token must be base64url' })
  token!: string;

  @IsString()
  @MinLength(limits.passwordMin)
  @MaxLength(limits.passwordMax)
  @Matches(new RegExp(patterns.password), {
    message: 'newPassword must contain a number',
  })
  newPassword!: string;
}
