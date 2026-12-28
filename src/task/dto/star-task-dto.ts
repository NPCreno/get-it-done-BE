import { IsBoolean } from 'class-validator';

/** PATCH /api/tasks/:task_id/star (FEAT-22a). */
export class StarTaskDto {
  @IsBoolean()
  starred!: boolean;
}
