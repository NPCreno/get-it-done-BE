import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsObject,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const { boards } = API_CONTRACT;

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
