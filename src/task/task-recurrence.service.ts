import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { TaskTemplateEntity } from './models/taskTemplate.entity';
import {
  DELETE_FORBIDDEN,
  rethrowAccess,
  TASK_NOT_FOUND,
} from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { lockBoards } from './board-lock';
import { TrashService } from 'src/trash/trash.service';

@Injectable()
export class TaskRecurrenceService {
  private readonly logger = new Logger('TaskService');

  constructor(
    @InjectRepository(TaskInstanceEntity)
    private readonly taskInstanceRepository: Repository<TaskInstanceEntity>,
    private readonly assign: TaskAssignService,
    private readonly trash: TrashService,
  ) {}

  async deleteRecurringTasks(
    taskTemplate_id: string,
    tokenUserId: string,
    includeCompleted: boolean,
  ): Promise<{
    status: string;
    message: string;
    data?: {
      deletedInstances: TaskInstanceEntity[];
      deletedTemplate: TaskTemplateEntity | null;
      trash_id: string;
    } | null;
    error?: any;
  }> {
    const queryRunner =
      this.taskInstanceRepository.manager.connection.createQueryRunner();

    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();

      // Get the template with required fields in a single query
      const template = await queryRunner.manager.findOne(TaskTemplateEntity, {
        where: { taskTemplate_id },
        select: ['id', 'taskTemplate_id', 'user_id', 'project_id', 'title'],
      });

      if (!template) {
        throw new NotFoundException(
          `Task template with ID ${taskTemplate_id} not found`,
        );
      }

      // FEAT-09a: the template's creator or the project owner. A member gets
      // 403, a stranger (or a creator who left the project) the same 404 as a
      // missing task.
      const isCreator = template.user_id === tokenUserId;
      if (!isCreator || template.project_id) {
        const [p]: { owner_id: string; is_member: boolean }[] =
          template.project_id
            ? await queryRunner.manager.query(
                `SELECT p."user_id" AS "owner_id",
                        (p."deletedAt" IS NULL AND EXISTS (
                          SELECT 1 FROM "project_members" m
                           WHERE m."project_id" = p."project_id"
                             AND m."user_id" = $2)) AS "is_member"
                   FROM "project_entity" p WHERE p."project_id" = $1`,
                [template.project_id, tokenUserId],
              )
            : [];
        if (p?.owner_id !== tokenUserId) {
          if (!p?.is_member) throw new NotFoundException(TASK_NOT_FOUND);
          if (!isCreator) throw new ForbiddenException(DELETE_FORBIDDEN);
        }
      }

      this.logger.debug(
        `Deleting tasks for template ${taskTemplate_id}, includeCompleted: ${includeCompleted}`,
      );

      // Board locks of every board its occurrences are on, before any task
      // row is touched (board-lock.ts), so a reorder can't deadlock with us.
      const boards: { project_id: string | null }[] =
        await queryRunner.manager.query(
          `SELECT DISTINCT "project_id" FROM "task_instance_entity"
            WHERE "templateId" = $1`,
          [template.id],
        );
      await lockBoards(queryRunner.manager, [
        template.project_id,
        ...boards.map((b) => b.project_id),
      ]);

      // Get all tasks for this template
      const allTasks = await queryRunner.manager.find(TaskInstanceEntity, {
        where: { template: { id: template.id } },
        select: ['id', 'task_id', 'status', 'title', 'due_date'],
        withDeleted: false,
      });

      this.logger.debug(
        `Found ${allTasks.length} total tasks for template ${taskTemplate_id}`,
      );

      // FEAT-21a: the series goes to the caller's trash. Its open copies (and
      // with includeCompleted the done ones too) go with the template; done
      // copies that stay become standalone, as the old hard delete left them.
      const deletedInstances = includeCompleted
        ? allTasks
        : allTasks.filter((task) => task.status !== 'Complete');
      const kept = allTasks.filter((t) => !deletedInstances.includes(t));
      const trashId = await this.trash.trashSeries(
        queryRunner.manager,
        template,
        deletedInstances.map((t) => t.id),
        kept.map((t) => t.id),
        tokenUserId,
      );
      this.logger.debug(
        `Moved template ${taskTemplate_id} and ${deletedInstances.length} tasks to the trash`,
      );

      // Commit the transaction
      await queryRunner.commitTransaction();
      this.assign.tasksChanged(template.project_id, tokenUserId);

      const keptCount = allTasks.length - deletedInstances.length;
      return {
        status: 'success',
        message: `Successfully deleted ${deletedInstances.length} task instances and the task template${keptCount > 0 ? ` (${keptCount} completed tasks converted to standalone)` : ''}`,
        data: {
          deletedInstances,
          deletedTemplate: template,
          trash_id: trashId,
        },
      };
    } catch (error: any) {
      this.logger.error('Error in deleteRecurringTasks:', error);
      if (queryRunner.isTransactionActive) {
        try {
          await queryRunner.rollbackTransaction();
          this.logger.debug('Transaction rolled back successfully');
        } catch (rollbackError) {
          this.logger.error('Failed to rollback transaction', rollbackError);
        }
      }
      rethrowAccess(error);

      return {
        status: 'error',
        message: 'Failed to delete recurring tasks',
        error: error?.message || 'An unexpected error occurred',
      };
    } finally {
      try {
        if (queryRunner.isReleased === false) {
          await queryRunner.release();
        }
      } catch (releaseError) {
        this.logger.error('Failed to release query runner', releaseError);
      }
    }
  }
}
