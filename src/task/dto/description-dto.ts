import { IsBoolean, IsString, MaxLength, ValidateIf } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const notNull = (_o: unknown, v: unknown) => v !== null;

/** PUT /api/tasks/:id/description and /api/projects/:id/description (FEAT-30). */
export class SaveDescriptionDto {
  /** Markdown; null clears it. */
  @ValidateIf(notNull)
  @IsString()
  @MaxLength(API_CONTRACT.limits.descriptionMax)
  description!: string | null;

  /** The text the edit started from; not length-checked against the limit. */
  @ValidateIf(notNull)
  @IsString()
  base!: string | null;
}

/** POST /api/tasks/:task_id/description/editing (FEAT-30). */
export class DescriptionEditingDto {
  @IsBoolean()
  editing!: boolean;
}

/** `saved: false`: someone saved first; `description` is what is there now. */
export interface SavedDescription {
  saved: boolean;
  description: string | null;
  /** Who saved the text that is there now, when `saved` is false. */
  by: string | null;
}
