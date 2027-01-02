import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
  ValidationOptions,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { isValidTimeZone } from 'src/common/local-time';
import { isShortcuts, type Shortcuts } from '../shortcuts';

const { limits, patterns } = API_CONTRACT;

export const TIME_ZONE_INVALID =
  'timeZone must be an IANA time zone name, like Asia/Manila.';
export const MONTH_REVIEW_SEEN_INVALID = 'monthReviewSeen must be YYYY-MM.';
export const MONTH_REVIEW_SEEN_FUTURE =
  "monthReviewSeen can't be in the future.";

export const SHORTCUTS_INVALID = 'shortcuts is not valid.';

/** R3a's tz rule (an IANA name or an alias Intl resolves). */
function IsTimeZone(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isTimeZone',
      validator: { validate: (v: unknown) => isValidTimeZone(v) },
    },
    options,
  );
}

/** A switch is optional, but never null (the columns are NOT NULL). */
const optionalBoolean = () => ValidateIf((_o, v) => v !== undefined);

/**
 * PATCH /api/users/me/preferences (R4a). Any subset; the owner comes from
 * the token. Not an identity change: no six-month rule, identityChangedAt
 * untouched. `timeZone: null` resets to UTC.
 */
export class UpdatePreferencesDto {
  @optionalBoolean()
  @IsBoolean()
  notifyTaskReminders?: boolean;

  @optionalBoolean()
  @IsBoolean()
  notifyFocusFinished?: boolean;

  @optionalBoolean()
  @IsBoolean()
  notifyDailySummary?: boolean;

  @optionalBoolean()
  @IsBoolean()
  notifyWeeklyRecap?: boolean;

  @IsOptional()
  @IsTimeZone({ message: TIME_ZONE_INVALID })
  timeZone?: string | null;

  /**
   * RD-5a: YYYY-MM, or null (never seen). Not after the current month in the
   * user's zone (AccountService: 400 MONTH_REVIEW_SEEN_FUTURE).
   */
  @IsOptional()
  @Matches(new RegExp(API_CONTRACT.dashboard.monthPattern), {
    message: MONTH_REVIEW_SEEN_INVALID,
  })
  monthReviewSeen?: string | null;

  /**
   * FEAT-16e: which dashboard Home shows; null = legacy. Only the mode
   * changes: the saved bulletin layout stays as it was.
   */
  @IsOptional()
  @IsIn(API_CONTRACT.dashboardModes as readonly string[])
  dashboardMode?: string | null;

  /** FEAT-34: switches and changed keys, sent whole; null = all defaults. */
  @IsOptional()
  @ValidateBy(
    { name: 'isShortcuts', validator: { validate: isShortcuts } },
    { message: SHORTCUTS_INVALID },
  )
  shortcuts?: Shortcuts | null;
}

/** POST /api/users/me/password (R4a). newPassword follows the signup rules. */
export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  currentPassword!: string;

  @IsString()
  @MinLength(limits.passwordMin)
  @MaxLength(limits.passwordMax)
  @Matches(new RegExp(patterns.password), {
    message: 'newPassword must contain a number',
  })
  newPassword!: string;
}

/** POST /api/users/me/delete (R4a). */
export class DeleteAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  password!: string;
}
