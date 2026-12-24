import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const { limits } = API_CONTRACT;

/** SUB-01: a new title for a subtask. Trimmed before the length check. */
export class RenameSubTaskDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(limits.titleMin)
  @MaxLength(limits.titleMax)
  title!: string;
}
