import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const S = API_CONTRACT.sorts;

/** PUT /api/tasks/sorts (FEAT-23a): API_CONTRACT.sorts.fields.saveBody. */
export class SaveSortDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  list!: string;

  @IsIn(S.sortFields)
  field!: (typeof S.sortFields)[number];

  @IsIn(S.dirs)
  dir!: (typeof S.dirs)[number];

  /** The list's whole manual order, top first; left out: the saved one stays. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(S.orderMax)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  order?: string[];
}
