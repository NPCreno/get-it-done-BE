import { Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const S = API_CONTRACT.sync;
const notNull = (_o: unknown, v: unknown) => v !== null;

/** One side of a clash: `text` for title, priority and description, else the days. */
export class ClashSideDto {
  @IsOptional()
  @IsString()
  @MaxLength(API_CONTRACT.limits.descriptionMax)
  text?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsISO8601()
  start?: string | null;

  @IsOptional()
  @ValidateIf(notNull)
  @IsISO8601()
  due?: string | null;
}

/** POST /api/task-sync/:task_id/clash (FEAT-35). */
export class RecordClashDto {
  @IsIn([...S.clashFields])
  field!: (typeof S.clashFields)[number];

  /** Whose value the task has now. */
  @IsIn([...S.sides])
  kept!: (typeof S.sides)[number];

  @IsDefined()
  @ValidateNested()
  @Type(() => ClashSideDto)
  mine!: ClashSideDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => ClashSideDto)
  theirs!: ClashSideDto;

  /** The name of who made the other change. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  by?: string | null;
}
