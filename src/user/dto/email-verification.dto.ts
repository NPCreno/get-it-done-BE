import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { RESET_TOKEN_PATTERN } from 'src/auth/reset-token';

/**
 * POST /api/auth/verify-email (FEAT-13a, public). `token` is the base64url
 * string from the link's #fragment.
 */
export class VerifyEmailDto {
  @IsString()
  @MinLength(1)
  @MaxLength(API_CONTRACT.emailVerification.tokenMax)
  @Matches(RESET_TOKEN_PATTERN, { message: 'token must be base64url' })
  token!: string;
}
