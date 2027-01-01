import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { SaveDescriptionDto, SavedDescription } from './dto/description-dto';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { descriptionChange, recordActivity } from './task-activity';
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
        const change = before
          ? descriptionChange(before.text, result.description)
          : null;
        if (change) await recordActivity(m, { taskId }, userId, change);
        if (!result.saved) result.by = await this.lastWriter(m, taskId);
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

  /** Who changed the text last, from the task's activity; null from before it was kept. */
  private async lastWriter(
    m: EntityManager,
    taskId: string,
  ): Promise<string | null> {
    const rows: { username: string | null }[] = await m.query(
      `SELECT u."username" FROM "task_activity" a
         LEFT JOIN "users" u ON u."user_id" = a."user_id"
        WHERE a."task_id" = $1 AND a."kind" IN ('description', 'check')
        ORDER BY a."created_at" DESC LIMIT 1`,
      [taskId],
    );
    return rows[0]?.username ?? null;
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
