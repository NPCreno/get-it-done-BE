import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { API_CONTRACT } from 'src/common/api-contract';
import { trimString } from '../identifier';

const { limits, patterns, recovery } = API_CONTRACT;

/** POST /api/users/me/recovery-codes (FEAT-12a). */
export class CreateRecoveryCodesDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  currentPassword!: string;
}

/**
 * POST /api/auth/recover (FEAT-12a, public). `identifier` is a username or
 * an email (one with `@`), trimmed. `code` is what the user typed (case,
 * spaces and dashes are ignored). `newPassword` follows the signup rules.
 */
export class RecoverDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(recovery.identifierMax)
  identifier!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(recovery.codeInputMax)
  code!: string;

  @IsString()
  @MinLength(limits.passwordMin)
  @MaxLength(limits.passwordMax)
  @Matches(new RegExp(patterns.password), {
    message: 'newPassword must contain a number',
  })
  newPassword!: string;
}
