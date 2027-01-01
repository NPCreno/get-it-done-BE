import {
  IsBoolean,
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
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const F = API_CONTRACT.files;

/**
 * API_CONTRACT.files.fields.addBody, from the FE server route only, after it
 * stored the file and read its real type and size.
 */
export class AddFileDto {
  /** Made by the browser: the description names the file before it is there. */
  @IsUUID()
  id!: string;

  /** The file is this task's. */
  @IsString()
  @MaxLength(100)
  task_id!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(F.nameMax)
  // eslint-disable-next-line no-control-regex -- control characters are refused
  @Matches(/^[^\u0000-\u001f]*$/, {
    message: 'name has characters in it that a file name cannot',
  })
  name!: string;

  @IsIn(Object.values(F.types))
  mime!: string;

  @IsInt()
  @Min(1)
  @Max(F.maxBytes)
  bytes!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  width?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  height?: number;

  @IsString()
  @MaxLength(500)
  url!: string;

  /** It waits for a comment that is being written. */
  @IsOptional()
  @IsBoolean()
  in_comment?: boolean;
}
