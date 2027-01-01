import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SaveDescriptionDto, SavedDescription } from './dto/description-dto';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { saveDescription } from './task-description';
import { DESCRIPTION_EDITING, DescriptionEditingEvent } from './task-events';

/** FEAT-30: a task's description, saved with a check, and who is editing it. */
@Injectable()
export class TaskDescriptionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
    private readonly events: EventEmitter2,
  ) {}

  async save(
    taskId: string,
    dto: SaveDescriptionDto,
    userId: string,
  ): Promise<SavedDescription> {
    const { result, projectId, changed } = await this.dataSource.transaction(
      async (m) => {
        const task = await this.access.assertCanUseTask(taskId, userId, {
          manager: m,
        });
        const { result, before } = await saveDescription(
          m,
          'task',
          taskId,
          dto,
        );
        return {
          result,
          projectId: task.project_id,
          changed: before !== null,
        };
      },
    );
    if (changed) this.assign.tasksChanged(projectId, userId);
    return result;
  }

  /** Nothing is stored: the others on the project hear it, or nobody. */
  async editing(
    taskId: string,
    editing: boolean,
    userId: string,
  ): Promise<void> {
    const task = await this.access.assertCanUseTask(taskId, userId);
    if (!task.project_id) return;
    const rows: { username: string }[] = await this.dataSource.query(
      `SELECT "username" FROM "users" WHERE "user_id" = $1`,
      [userId],
    );
    this.events.emit(DESCRIPTION_EDITING, {
      projectId: task.project_id,
      actorId: userId,
      taskId,
      username: rows[0]?.username ?? '',
      editing,
    } satisfies DescriptionEditingEvent);
  }
}
