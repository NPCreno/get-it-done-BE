import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { cleanTagName } from '../tag-rules';

const T = API_CONTRACT.tags;
const NAME = new RegExp(T.namePattern, 'u');
const clean = (v: unknown): unknown =>
  typeof v === 'string' ? cleanTagName(v) : v;

/** A task's tags by name, in order; a name that is no tag yet makes one. */
export const IsTagNames = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      Array.isArray(value) ? value.map(clean) : value,
    ),
    IsArray(),
    ArrayMaxSize(T.perTaskMax, { message: T.messages.tooMany }),
    IsString({ each: true }),
    Matches(NAME, { each: true, message: T.messages.badName }),
  );

/** PUT /api/tasks/:task_id/tags: replaces my tags on it. */
export class SetTaskTagsDto {
  @IsTagNames()
  tags!: string[];
}

/** PATCH /api/tags/:id */
export class UpdateTagDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => clean(value))
  @IsString()
  @Matches(NAME, { message: T.messages.badName })
  name?: string;

  @IsOptional()
  @IsIn([...T.colors])
  color?: (typeof T.colors)[number];
}

/** POST /api/tags/:id/merge */
export class MergeTagDto {
  @IsUUID()
  into!: string;
}

/** PUT /api/tags/filters: an empty `tags` clears the list's filter. */
export class SaveTagFilterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  list!: string;

  @IsArray()
  @ArrayMaxSize(T.perUserMax)
  @IsUUID(undefined, { each: true })
  tags!: string[];

  @IsIn([...T.matches])
  match!: (typeof T.matches)[number];
}
