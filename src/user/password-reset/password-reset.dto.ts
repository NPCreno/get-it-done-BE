import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const { limits, patterns } = API_CONTRACT;

/** POST /api/auth/password/forgot (FEAT-01a). Any string is accepted: the answer never says whether it matched. */
export class ForgotPasswordDto {
  @IsString()
  @MaxLength(254)
  email!: string;
}

/** POST /api/auth/password/reset (FEAT-01a). newPassword follows the signup rules. */
export class ResetPasswordDto {
  @IsString()
  @MaxLength(100)
  token!: string;

  @IsString()
  @MinLength(limits.passwordMin)
  @MaxLength(limits.passwordMax)
  @Matches(new RegExp(patterns.password), {
    message: 'newPassword must contain a number',
  })
  newPassword!: string;
}
