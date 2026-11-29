import { Type } from 'class-transformer';
import {
  IsDate,
  IsHexColor,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import type { ProjectStatus } from '../models/projects.entity';

const { limits } = API_CONTRACT;

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(limits.titleMin)
  @MaxLength(limits.titleMax)
  title?: string;

  // null clears the value
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(limits.descriptionMax)
  description?: string | null;

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(limits.colorLabelMax)
  colorLabel?: string;

  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @Type(() => Date)
  @IsDate()
  due_date?: Date | null;

  /**
   * R3a: owner only (a member gets 403 OWNER_ONLY). Moving to `finished`
   * sets finishedAt; leaving it clears finishedAt. Optional but never null.
   */
  @ValidateIf((_o, v) => v !== undefined)
  @IsIn([...API_CONTRACT.projects.statuses])
  status?: ProjectStatus;
}
