import { Module } from '@nestjs/common';
import { TrashModule } from 'src/trash/trash.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { TaskTemplateEntity } from './models/taskTemplate.entity';
import { AuthModule } from 'src/auth/auth.module';
import { TaskController } from './task.controller';
import { TaskService } from './task.service';
import { TaskQueryService } from './task-query.service';
import { SubTaskService } from './subtask.service';
import { TaskStatusService } from './task-status.service';
import { TaskStatsService } from './task-stats.service';
import { TaskStreakService } from './task-streak.service';
import { TaskDayService } from './task-day.service';
import { TaskRecurrenceService } from './task-recurrence.service';
import { UserModule } from 'src/user/user.module';
import { ProjectEntity } from 'src/projects/models/projects.entity';
import { UserEntity } from 'src/user/models/user.entity';
import { TaskGeneratorService } from './taskGenerator.service';
import { TaskSubInstanceEntity } from './models/taskSubInstance.entity';
import { ChatModule } from 'src/chat/chat.module';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { MonthReviewService } from './month-review.service';
import { ReviewController } from './review.controller';
import { TaskSeriesService } from './task-series.service';
import { TaskDescriptionService } from './task-description.service';
import { TaskStarService } from './task-star.service';
import { TaskStarEntity } from './models/task-star.entity';
import { TaskSortService } from './task-sort.service';
import { SortPrefEntity } from './models/sort-pref.entity';
import { ManualRankEntity } from './models/manual-rank.entity';
import { TagEntity } from './models/tag.entity';
import { TaskTagEntity } from './models/task-tag.entity';
import { TagFilterEntity } from './models/tag-filter.entity';
import { TableViewEntity } from './models/table-view.entity';
import { TaskCommentEntity } from './models/task-comment.entity';
import { TaskCommentReadEntity } from './models/task-comment-read.entity';
import { TaskActivityEntity } from './models/task-activity.entity';
import { TaskFileEntity } from './models/task-file.entity';
import { TaskFileController } from './task-file.controller';
import { TaskFileService } from './task-file.service';
import { TaskLinkEntity } from './models/task-link.entity';
import { TaskLinkController } from './task-link.controller';
import { TaskLinkService } from './task-link.service';
import { TaskSyncController } from './task-sync.controller';
import { TaskSyncService } from './task-sync.service';
import { TaskCommentController } from './task-comment.controller';
import { TaskCommentService } from './task-comment.service';
import { TableViewController } from './table-view.controller';
import { TableViewService } from './table-view.service';
import { TagController } from './tag.controller';
import { TaskTagService } from './task-tag.service';
import { TaskRepeatService } from './task-repeat.service';
import { TaskPositionService } from './task-position.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TaskInstanceEntity,
      TaskTemplateEntity,
      ProjectEntity,
      UserEntity,
      TaskSubInstanceEntity,
      TaskStarEntity,
      SortPrefEntity,
      ManualRankEntity,
      TagEntity,
      TaskTagEntity,
      TagFilterEntity,
      TableViewEntity,
      TaskCommentEntity,
      TaskCommentReadEntity,
      TaskActivityEntity,
      TaskFileEntity,
      TaskLinkEntity,
    ]),
    AuthModule,
    TrashModule,
    UserModule,
    // FEAT-09a: ChatAccessService.assertCanChat is "owner or member".
    ChatModule,
  ],
  providers: [
    TaskAccessService,
    TaskAssignService,
    TaskService,
    TaskQueryService,
    SubTaskService,
    TaskStatusService,
    TaskStatsService,
    TaskStreakService,
    TaskDayService,
    TaskRecurrenceService,
    TaskGeneratorService,
    MonthReviewService,
    TaskPositionService,
    TaskRepeatService,
    TaskSeriesService,
    TaskDescriptionService,
    TaskStarService,
    TaskSortService,
    TaskTagService,
    TableViewService,
    TaskCommentService,
    TaskFileService,
    TaskLinkService,
    TaskSyncService,
  ],
  controllers: [
    TaskController,
    ReviewController,
    TagController,
    TableViewController,
    TaskCommentController,
    TaskFileController,
    TaskLinkController,
    TaskSyncController,
  ],
  exports: [
    TaskAccessService,
    TaskAssignService,
    TaskService,
    TaskQueryService,
    SubTaskService,
    TaskStatusService,
    TaskStatsService,
    TaskStreakService,
    TaskDayService,
    TaskGeneratorService,
  ],
})
export class TaskModule {}
