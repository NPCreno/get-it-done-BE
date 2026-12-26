import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { API_CONTRACT } from 'src/common/api-contract';
import { trimString } from '../identifier';
import { refTransform } from 'src/analytics/signup-ref';

const { limits, patterns } = API_CONTRACT;

export class CreateUserDto {
  @IsString()
  @MinLength(limits.fullnameMin)
  @MaxLength(limits.fullnameMax)
  fullname!: string;

  @IsString()
  @MinLength(limits.usernameMin)
  @MaxLength(limits.usernameMax)
  @Matches(new RegExp(patterns.username))
  username!: string;

  /** Trimmed before validation (BUG-01); a bad email gets the same error. */
  @Transform(trimString)
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(limits.passwordMin)
  @MaxLength(limits.passwordMax)
  @Matches(new RegExp(patterns.password))
  password!: string;

  /**
   * ANL-01: the campaign tag the visitor came with (?ref= / utm_source),
   * counted in admin analytics. A tag that doesn't fit is dropped, never 400.
   */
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
