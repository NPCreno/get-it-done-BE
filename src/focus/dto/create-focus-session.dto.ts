import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const F = API_CONTRACT.focus;
const MIN_MS = 60_000;
// An ISO 8601 instant must carry its zone (Z or ±hh:mm): a bare local time
// would be read in the server's zone.
const WITH_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/;

const ms = (v: unknown): number =>
  typeof v === 'string' ? Date.parse(v) : Number.NaN;

/** Pure bounds check, unit tested. Other validators report the type errors. */
export function focusWindowOk(value: unknown, now = Date.now()): boolean {
  const t = ms(value);
  if (Number.isNaN(t)) return true;
  return (
    t <= now + F.futureSkewMinutes * MIN_MS &&
    t >= now - F.maxAgeDays * 24 * 60 * MIN_MS
  );
}

/** Not more than 5 minutes in the future nor more than 7 days in the past. */
function IsInFocusWindow(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isInFocusWindow',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => focusWindowOk(value),
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} must be at most ${F.futureSkewMinutes} minutes in the future and at most ${F.maxAgeDays} days in the past`,
      },
    });
}

/** endedAt is strictly after startedAt. */
function IsAfterStart(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isAfterStart',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const end = ms(value);
          const start = ms((args.object as CreateFocusSessionDto).startedAt);
          if (Number.isNaN(end) || Number.isNaN(start)) return true;
          return end > start;
        },
        defaultMessage: () => 'endedAt must be after startedAt',
      },
    });
}

/** minutes is at most the span's length in minutes + 1. */
function FitsSpan(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'fitsSpan',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const o = args.object as CreateFocusSessionDto;
          const span = ms(o.endedAt) - ms(o.startedAt);
          if (typeof value !== 'number' || Number.isNaN(span)) return true;
          return value <= span / MIN_MS + 1;
        },
        defaultMessage: () =>
          'minutes must not be more than the time between startedAt and endedAt (+1)',
      },
    });
}

/**
 * R3a: one finished focus session. The user comes from the token and the
 * project from the task; neither is a body field.
 */
export class CreateFocusSessionDto {
  /** The client's own id for this session; a repeat returns the stored row. */
  @IsUUID('all')
  clientId!: string;

  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE, { message: 'startedAt must include a time zone' })
  @IsInFocusWindow()
  startedAt!: string;

  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE, { message: 'endedAt must include a time zone' })
  @IsInFocusWindow()
  @IsAfterStart()
  endedAt!: string;

  @IsInt()
  @Min(F.minutesMin)
  @Max(F.minutesMax)
  @FitsSpan()
  minutes!: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  taskId?: string;
}
