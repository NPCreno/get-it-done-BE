import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimBody } from 'src/chat/dto/send-message.dto';
import { API_CONTRACT } from 'src/common/api-contract';

const C = API_CONTRACT.comments;

class MentionsDto {
  /** User ids; ones not on the project or not in the text are dropped. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(C.mentionsMax)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  mentions?: string[];
}

/** API_CONTRACT.comments.fields.editBody */
export class EditCommentDto extends MentionsDto {
  @Transform(trimBody)
  @IsString()
  @MinLength(1)
  @MaxLength(C.bodyMax)
  // eslint-disable-next-line no-control-regex -- NUL is the character refused
  @Matches(/^[^\u0000]*$/, { message: 'body must not contain NUL characters' })
  body!: string;
}

/** API_CONTRACT.comments.fields.addBody */
export class AddCommentDto extends MentionsDto {
  /** Empty only with files. */
  @Transform(trimBody)
  @IsString()
  @ValidateIf((o: AddCommentDto) => !o.files?.length || o.body !== '')
  @MinLength(1)
  @MaxLength(C.bodyMax)
  // eslint-disable-next-line no-control-regex -- NUL is the character refused
  @Matches(/^[^\u0000]*$/, { message: 'body must not contain NUL characters' })
  body!: string;

  /** FEAT-31: my files added to this task for it (`in_comment`). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(API_CONTRACT.files.perComment)
  @IsUUID(undefined, { each: true })
  files?: string[];

  /** Made by the sender, so a retry can't post twice. */
  @IsOptional()
  @IsUUID()
  id?: string;

  /** A repeating task only; the whole series when left out. */
  @IsOptional()
  @IsIn(C.scopes)
  scope?: (typeof C.scopes)[number];
}

export class ListCommentsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(C.pageMax)
  limit?: number;

  /** Comments older than this one. */
  @IsOptional()
  @IsUUID()
  before?: string;

  /** The first page reaches back to this one. */
  @IsOptional()
  @IsUUID()
  around?: string;
}

export class ReadCommentsDto {
  @IsUUID()
  comment_id!: string;
}

export class CommentFilterDto {
  @IsIn(C.filters)
  filter!: (typeof C.filters)[number];
}
