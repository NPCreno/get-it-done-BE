import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { API_CONTRACT } from 'src/common/api-contract';
import { refTransform } from 'src/analytics/signup-ref';

const S = API_CONTRACT.social;

/** POST .../:provider/start (FEAT-04a/04d). */
export class SocialStartDto {
  /** Login only: a long session, like the login form's Remember me. */
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;

  /** ANL-01, login only: the campaign tag a new account is counted under. */
  @IsOptional()
  @Transform(refTransform)
  @IsString()
  @Matches(new RegExp(API_CONTRACT.analytics.refPattern))
  ref?: string;

  /** ANL-01: the utm_campaign it came with; dropped when it doesn't fit. */
  @IsOptional()
  @Transform(refTransform)
  @IsString()
  @Matches(new RegExp(API_CONTRACT.analytics.refPattern))
  campaign?: string;
}

/**
 * POST .../:provider/callback (FEAT-04a/04d): the `code` and `state` the
 * provider sent back to the website's callback page.
 */
export class SocialCallbackDto {
  @IsString()
  @MinLength(1)
  @MaxLength(S.codeMax)
  // Provider codes are printable ASCII without spaces.
  @Matches(/^[\x21-\x7e]+$/, { message: 'code is invalid' })
  code!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(S.stateMax)
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'state must be base64url' })
  state!: string;
}
