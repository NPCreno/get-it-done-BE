import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const L = API_CONTRACT.links;

/** API_CONTRACT.links.fields.pair: `after` comes after `before` (task ids). */
export class LinkPairDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  before!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  after!: string;
}

export class AddLinksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.batchMax)
  @ValidateNested({ each: true })
  @Type(() => LinkPairDto)
  links!: LinkPairDto[];
}

/** Link ids, as a row's `links` has them. */
export class LinkIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.idsMax)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];
}

export class LinkChoicesDto {
  /** The tasks to link: one, or the selected ones. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.batchMax)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tasks!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
