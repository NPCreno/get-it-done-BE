import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const { boards } = API_CONTRACT;

/**
 * Text jsonb can store: no NUL and no unpaired surrogate (both pass JSON but
 * PostgreSQL rejects them). Matched per UTF-16 unit, so no `u` flag.
 */
export const JSONB_SAFE_TEXT =
  // eslint-disable-next-line no-control-regex
  /^(?:[^\u0000\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/;

/** API_CONTRACT.boards.fields.filterSet. Every key is required (PUT replaces). */
export class BoardFilterSetDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(boards.filterStatuses.length)
  @IsIn(boards.filterStatuses, { each: true })
  status!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(API_CONTRACT.taskPriorities.length)
  @IsIn(API_CONTRACT.taskPriorities, { each: true })
  priority!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(boards.dueFilters.length)
  @IsIn(boards.dueFilters, { each: true })
  due!: string[];

  @IsIn(boards.assigneeFilters)
  assignee!: string;

  @IsString()
  @MaxLength(boards.queryMax)
  @Matches(JSONB_SAFE_TEXT, {
    message: 'q has a character that cannot be saved.',
  })
  q!: string;
}

/** PUT /api/projects/:project_id/filters (FEAT-15a): replaces the saved set. */
export class PutBoardFiltersDto {
  @IsObject()
  @ValidateNested()
  @Type(() => BoardFilterSetDto)
  filters!: BoardFilterSetDto;

  @IsIn(boards.sorts)
  sort!: string;
}
