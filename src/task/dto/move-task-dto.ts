import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * PATCH /api/tasks/:task_id/position (FEAT-15a). The task lands on
 * `projectId`'s board right after `beforeId` (the task above it), else right
 * before `afterId` (the task below it), else at the top. Moving to another
 * board is the same call.
 */
export class MoveTaskDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  projectId!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  beforeId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  afterId?: string;
}
