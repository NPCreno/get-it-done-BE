import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { JSONB_SAFE_TEXT } from 'src/projects/dto/board-filters-dto';

const T = API_CONTRACT.tableViews;

/** API_CONTRACT.tableViews.fields.filters. Every key is required. */
export class TableFiltersDto {
  @IsIn(T.statuses)
  status!: string;

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(API_CONTRACT.taskPriorities.length)
  @IsIn(API_CONTRACT.taskPriorities, { each: true })
  priority!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(T.dueFilters.length)
  @IsIn(T.dueFilters, { each: true })
  due!: string[];

  /** Project ids, and `none` for tasks without one. */
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(T.projectsMax)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @Matches(JSONB_SAFE_TEXT, {
    each: true,
    message: 'projects has a character that cannot be saved.',
  })
  projects!: string[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(API_CONTRACT.tags.perUserMax)
  @IsUUID(undefined, { each: true })
  tags!: string[];

  @IsIn(API_CONTRACT.tags.matches)
  match!: string;
}

/** API_CONTRACT.tableViews.fields.sort */
export class TableSortDto {
  @IsIn(T.sortFields)
  field!: string;

  @IsIn(API_CONTRACT.sorts.dirs)
  dir!: string;
}

/** API_CONTRACT.tableViews.fields.column; no width: the default one. */
export class TableColumnDto {
  @IsIn(T.columns)
  id!: string;

  @IsOptional()
  @IsInt()
  @Min(T.widthMin)
  @Max(T.widthMax)
  width?: number | null;

  @IsBoolean()
  hidden!: boolean;
}

/** PUT /api/table-views (FEAT-27): replaces the saved view of one table. */
export class SaveTableViewDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  list!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => TableFiltersDto)
  filters!: TableFiltersDto;

  @IsIn(T.groups)
  group!: string;

  /** null: the manual order. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => TableSortDto)
  sort?: TableSortDto | null;

  @IsArray()
  @ArrayMaxSize(T.columns.length)
  @ArrayUnique((c: TableColumnDto) => c?.id)
  @ValidateNested({ each: true })
  @Type(() => TableColumnDto)
  columns!: TableColumnDto[];
}
