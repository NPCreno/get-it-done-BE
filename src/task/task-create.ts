import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { CreateTaskDto } from './dto/create-task-dto';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { TaskSubInstanceEntity } from './models/taskSubInstance.entity';

/** The old repeat fields, when a repeating task comes without `repeat`. */
export function assertRepeatFields(dto: CreateTaskDto): void {
  if (dto.repeat) return;
  if (!dto.repeat_every)
    throw new BadRequestException(
      'repeat_every is required for recurring tasks',
    );
  if (!dto.start_date)
    throw new BadRequestException('start_date is required for recurring tasks');
  if (dto.repeat_every === 'Week' && !dto.repeat_days?.length)
    throw new BadRequestException(
      'repeat days is required when repeat every is "Week"',
    );
}

/**
 * FEAT-35: what an id a device chose made already, so sending it again (its
 * answer was lost) adds nothing. Someone else's id is refused.
 */
export async function madeBefore<
  T extends TaskInstanceEntity | TaskSubInstanceEntity,
>(
  m: EntityManager,
  entity: new () => T,
  where: Record<string, string | undefined>,
  userId: string,
): Promise<T | null> {
  if (Object.values(where).some((id) => !id)) return null;
  const row = await m.findOne(entity, {
    where: where as never,
    relations: ['user'] as never,
    withDeleted: true,
  });
  if (!row) return null;
  if (row.user?.user_id !== userId)
    throw new ConflictException(API_CONTRACT.sync.messages.idTaken);
  return Object.assign(row, { user: undefined });
}
