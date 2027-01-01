import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TaskService } from './task.service';
import { TaskQueryService } from './task-query.service';
import { SubTaskService } from './subtask.service';
import { TaskStatusService } from './task-status.service';
import { TaskStatsService } from './task-stats.service';
import { TaskStreakService } from './task-streak.service';
import { TaskRecurrenceService } from './task-recurrence.service';
import { CreateTaskDto } from './dto/create-task-dto';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { SelfParam } from 'src/auth/guards/self-param.guard';
import { TaskTemplateEntity } from './models/taskTemplate.entity';
import { UpdateTaskDto } from './dto/update-task-dto';
import { UpdateRepeatDto } from './dto/repeat-dto';
import { TaskRepeat, TaskRepeatService } from './task-repeat.service';
import { IDashboardData } from './interfaces/dashboardData';
import { StatusValidationPipe } from 'src/pipes/status-validation.pipe';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { ParseArrayPipe } from '@nestjs/common';
import { TaskSubInstanceEntity } from './models/taskSubInstance.entity';
import { CreateTaskSubInstanceDto } from './dto/create-task-subInstance-dto';
import { RenameSubTaskDto } from './dto/rename-subtask-dto';
import { SetAssigneeDto } from './dto/set-assignee-dto';
import { MoveTaskDto } from './dto/move-task-dto';
import { MovedTask, TaskPositionService } from './task-position.service';
import {
  DescriptionEditingDto,
  SaveDescriptionDto,
  SavedDescription,
} from './dto/description-dto';
import { TaskDescriptionService } from './task-description.service';
import { StarTaskDto } from './dto/star-task-dto';
import { TaskStarService } from './task-star.service';
import { SetTaskTagsDto } from './dto/tag-dto';
import { TaskTags, TaskTagService } from './task-tag.service';
import { SaveSortDto } from './dto/save-sort-dto';
import { SavedSort, TaskSortService } from './task-sort.service';
import { TaskAssignService } from './task-assign.service';
import {
  StarredTaskRow,
  TaskInstanceResponse,
  TaskStarResult,
} from './interfaces/taskInstanceResponse';
import { TaskDayService } from './task-day.service';
import { OptionalTimeZonePipe } from 'src/common/local-time';
import { parseMonth } from './local-days';

/** month 1-12 and a 4-digit year (task-distribution, calendar-heatmap). */
function checkMonthYear(month: string, year: string) {
  if (!month || !year) {
    throw new BadRequestException('Both month and year are required');
  }
  const m = Number(month);
  if (!/^\d{1,2}$/.test(month) || m < 1 || m > 12 || !/^\d{4}$/.test(year)) {
    throw new BadRequestException('Invalid month or year');
  }
}
@Controller('api/tasks')
export class TaskController {
  constructor(
    private taskService: TaskService,
    private taskQueryService: TaskQueryService,
    private subTaskService: SubTaskService,
    private taskStatusService: TaskStatusService,
    private taskStatsService: TaskStatsService,
    private taskStreakService: TaskStreakService,
    private taskRecurrenceService: TaskRecurrenceService,
    private taskAssignService: TaskAssignService,
    private taskDayService: TaskDayService,
    private taskPositionService: TaskPositionService,
    private taskStarService: TaskStarService,
    private taskSortService: TaskSortService,
    private taskRepeatService: TaskRepeatService,
    private taskTagService: TaskTagService,
    private taskDescriptionService: TaskDescriptionService,
  ) {}

  @UseGuards(AuthorizeGuard)
  @Post('create')
  async create(
    @Body() dto: CreateTaskDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskInstanceEntity | TaskTemplateEntity;
    error?: any;
  }> {
    return this.taskService.createTask(dto, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Post('bulk-create')
  async bulkCreate(
    @Body(
      new ParseArrayPipe({
        items: CreateTaskDto,
        whitelist: true,
        forbidNonWhitelisted: false,
        transformOptions: { enableImplicitConversion: false },
      }),
    )
    tasks: CreateTaskDto[],
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: (TaskInstanceEntity | TaskTemplateEntity)[];
    error?: any;
  }> {
    return this.taskService.createBulkTasks(tasks, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Post('createSubTask')
  async createSubTask(
    @Body() dto: CreateTaskSubInstanceDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskSubInstanceEntity;
    error?: any;
  }> {
    return this.subTaskService.createTaskSubInstance(dto, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Post('bulk-create-subtasks')
  async bulkCreateSubTasks(
    @Body(
      new ParseArrayPipe({
        items: CreateTaskSubInstanceDto,
        whitelist: true,
        forbidNonWhitelisted: false,
        transformOptions: { enableImplicitConversion: false },
      }),
    )
    bulkDto: CreateTaskSubInstanceDto[],
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskSubInstanceEntity[];
    error?: any;
  }> {
    return this.subTaskService.createBulkTaskSubInstances(bulkDto, userId);
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('getTasksByUser/:user_id')
  getTasksByUser(
    @AuthUserId() userId: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.taskQueryService.getTasksByUser(userId, startDate, endDate);
  }

  @UseGuards(AuthorizeGuard)
  @Get('getTasksByProj/:project_id')
  getTasksByProj(
    @AuthUserId() userId: string,
    @Param('project_id') project_id: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('repeats') repeats?: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    // BUG-10: `repeats=series` shows one row per repeating task (direction B).
    if (repeats !== undefined && repeats !== 'series')
      throw new BadRequestException('repeats must be series.');
    return this.taskQueryService.getTasksByProj(
      userId,
      project_id,
      startDate,
      endDate,
      repeats === 'series' ? { series: { tz } } : {},
    );
  }

  /** FEAT-22a: every unfinished task I starred, across projects. */
  @UseGuards(AuthorizeGuard)
  @Get('starred')
  async starred(
    @AuthUserId() userId: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ): Promise<{ status: 'success'; data: StarredTaskRow[] }> {
    const data = await this.taskStarService.listStarred(userId, tz);
    return { status: 'success', data };
  }

  /** FEAT-23a: my sort and manual order of every list I have sorted. */
  @UseGuards(AuthorizeGuard)
  @Get('sorts')
  async sorts(
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedSort[] }> {
    return { status: 'success', data: await this.taskSortService.all(userId) };
  }

  /** FEAT-23a: saves one list's sort and, when sent, its manual order. */
  @UseGuards(AuthorizeGuard)
  @Put('sorts')
  async saveSort(
    @Body() dto: SaveSortDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedSort }> {
    const data = await this.taskSortService.save(userId, dto);
    return { status: 'success', data };
  }

  /** FEAT-26: replaces my own tags on it, by name; new names become tags. */
  @UseGuards(AuthorizeGuard)
  @Put(':task_id/tags')
  async setTags(
    @Param('task_id') task_id: string,
    @Body() dto: SetTaskTagsDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: TaskTags }> {
    const data = await this.taskTagService.setTags(task_id, dto.tags, userId);
    return { status: 'success', data };
  }

  /** FEAT-25: how this task repeats (all null for a one-off task). */
  @UseGuards(AuthorizeGuard)
  @Get(':task_id/repeat')
  async repeat(
    @Param('task_id') task_id: string,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: TaskRepeat }> {
    const data = await this.taskRepeatService.get(task_id, userId);
    return { status: 'success', data };
  }

  /** FEAT-25: starts, changes or (rrule null) stops the repeating. */
  @UseGuards(AuthorizeGuard)
  @Patch(':task_id/repeat')
  async setRepeat(
    @Param('task_id') task_id: string,
    @Body() dto: UpdateRepeatDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: TaskRepeat }> {
    const data = await this.taskRepeatService.set(task_id, userId, dto);
    return { status: 'success', data };
  }

  @UseGuards(AuthorizeGuard)
  @Patch(':task_id')
  async update(
    @Param('task_id') task_id: string,
    @Body() updateTaskDto: UpdateTaskDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskInstanceEntity;
    error?: any;
  }> {
    return this.taskService.updateOne(task_id, updateTaskDto, userId);
  }

  /**
   * FEAT-09a: set or clear the assignee (the project owner or a member). The
   * task must be in a project; anyone who can edit it may assign it.
   */
  @UseGuards(AuthorizeGuard)
  @Patch(':task_id/assignee')
  async setAssignee(
    @Param('task_id') task_id: string,
    @Body() dto: SetAssigneeDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: TaskInstanceResponse }> {
    const data = await this.taskAssignService.setAssignee(
      task_id,
      dto.assignee_id,
      userId,
    );
    return { status: 'success', data };
  }

  /** FEAT-30: saves the description unless someone else changed it first. */
  @UseGuards(AuthorizeGuard)
  @Put(':task_id/description')
  async saveDescription(
    @Param('task_id') task_id: string,
    @Body() dto: SaveDescriptionDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedDescription }> {
    return {
      status: 'success',
      data: await this.taskDescriptionService.save(task_id, dto, userId),
    };
  }

  /** FEAT-30: "Ana is editing", for the others on the project. */
  @UseGuards(AuthorizeGuard)
  @Post(':task_id/description/editing')
  async descriptionEditing(
    @Param('task_id') task_id: string,
    @Body() dto: DescriptionEditingDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success' }> {
    await this.taskDescriptionService.editing(task_id, dto.editing, userId);
    return { status: 'success' };
  }

  /** FEAT-22a: my own star on a task I may see; a repeating task's series. */
  @UseGuards(AuthorizeGuard)
  @Patch(':task_id/star')
  async setStar(
    @Param('task_id') task_id: string,
    @Body() dto: StarTaskDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: TaskStarResult }> {
    const data = await this.taskStarService.setStar(
      task_id,
      dto.starred,
      userId,
    );
    return { status: 'success', data };
  }

  /**
   * FEAT-15a: reorder on a board, or move to another board (creator only;
   * clears the assignee). Anyone who can edit the task may reorder it.
   */
  @UseGuards(AuthorizeGuard)
  @Patch(':task_id/position')
  async moveTask(
    @Param('task_id') task_id: string,
    @Body() dto: MoveTaskDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: MovedTask }> {
    const data = await this.taskPositionService.move(task_id, dto, userId);
    return { status: 'success', data };
  }

  @UseGuards(AuthorizeGuard)
  @Delete(':task_id')
  async softDeleteOne(
    @Param('task_id') task_id: string,
    @AuthUserId() userId: string,
    @Query('skip') skip?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: (TaskInstanceEntity & { trash_id: string | null }) | null;
    error?: any;
  }> {
    // FEAT-21a: ?skip=true (a missed repeating day) keeps it out of the trash.
    return this.taskService.softDeleteOne(task_id, userId, {
      skip: skip === 'true',
    });
  }

  /** SUB-01: rename a subtask. */
  @UseGuards(AuthorizeGuard)
  @Patch('/subTask/:subTask_id')
  async renameSubTask(
    @Param('subTask_id') subTask_id: string,
    @Body() dto: RenameSubTaskDto,
    @AuthUserId() userId: string,
  ) {
    return this.subTaskService.renameSubTask(subTask_id, dto.title, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Delete('/subTask/:subTask_id')
  async softDeleteSubTask(
    @Param('subTask_id') subTask_id: string,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: TaskSubInstanceEntity | null;
    error?: any;
  }> {
    return this.subTaskService.softDeleteSubTask(subTask_id, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Delete(':task_id/hard')
  async hardDeleteOne(
    @Param('task_id') task_id: string,
    @AuthUserId() userId: string,
  ): Promise<TaskInstanceEntity> {
    return this.taskService.hardDeleteOne(task_id, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Delete('deleteRecurringTasks/:taskTemplate_id')
  async deleteRecurringTasks(
    @Param('taskTemplate_id') taskTemplate_id: string,
    @AuthUserId() userId: string,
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
    return this.taskRecurrenceService.deleteRecurringTasks(
      taskTemplate_id,
      userId,
      false,
    );
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('getDashboardData/:user_id')
  getDashboardData(
    @AuthUserId() userId: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ): Promise<{
    status: string;
    message: string;
    data?: IDashboardData;
    error?: string;
  }> {
    return this.taskStatsService.getDashboardData(userId, startDate, endDate);
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('completion-trend/:user_id')
  async getCompletionTrend(
    @AuthUserId() userId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    if (!startDate || !endDate) {
      throw new BadRequestException('Both startDate and endDate are required');
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new BadRequestException('Invalid date format');
    }

    if (start > end) {
      throw new BadRequestException('startDate must be before endDate');
    }

    const data = await this.taskStatsService.getTaskCompletionTrend(
      userId,
      startDate,
      endDate,
      tz,
    );
    return data;
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('task-distribution/:user_id')
  async getTaskDistribution(
    @AuthUserId() userId: string,
    @Query('month') month: string,
    @Query('year') year: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    checkMonthYear(month, year);
    const data = await this.taskStatsService.getTaskDistribution(
      userId,
      month,
      year,
      tz,
    );
    return data;
  }

  /** The months of `year` with a distribution count (1-12, ascending). */
  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('task-distribution/:user_id/months')
  async getTaskDistributionMonths(
    @AuthUserId() userId: string,
    @Query('year') year: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    if (!year || !/^\d{4}$/.test(year)) {
      throw new BadRequestException('Invalid year');
    }
    return this.taskStatsService.getTaskDistributionMonths(userId, year, tz);
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('calendar-heatmap/:user_id')
  async getCalendarHeatmap(
    @AuthUserId() userId: string,
    @Query('month') month: string,
    @Query('year') year: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    checkMonthYear(month, year);
    const data = await this.taskStatsService.getCalendarHeatmap(
      userId,
      month,
      year,
      tz,
    );
    return data;
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('streak/:user_id')
  async getStreakCount(
    @AuthUserId() userId: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    const data = await this.taskStreakService.getStreakCount(userId, tz);
    return data;
  }

  /** R6a: "Today's wins" in local days (API_CONTRACT.dashboard.fields.today). */
  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('today/:user_id')
  async getToday(
    @AuthUserId() userId: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    return {
      status: 'success',
      data: await this.taskDayService.today(userId, tz),
    };
  }

  /** R6a: one local month's completions (API_CONTRACT.dashboard.fields.month). */
  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('month/:user_id')
  async getMonth(
    @AuthUserId() userId: string,
    @Query('month') month: unknown,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ) {
    const m = parseMonth(month);
    return {
      status: 'success',
      data: await this.taskDayService.month(userId, m, tz),
    };
  }

  @UseGuards(AuthorizeGuard)
  @Patch('update-task-status/:task_id/status/:status')
  async updateTaskStatus(
    @AuthUserId() userId: string,
    @Param('task_id') task_id: string,
    @Param('status', new StatusValidationPipe()) status: string,
  ) {
    const data = await this.taskStatusService.updateTaskStatus(
      task_id,
      status,
      userId,
    );

    return data;
  }

  @UseGuards(AuthorizeGuard)
  @Patch('update-subtask-status/:taskSubInstance_id/status/:status')
  async updateSubTaskStatus(
    @AuthUserId() userId: string,
    @Param('taskSubInstance_id') taskSubInstance_id: string,
    @Param('status', new StatusValidationPipe()) status: string,
  ) {
    const data = await this.taskStatusService.updateSubTaskStatus(
      taskSubInstance_id,
      status,
      userId,
    );

    return data;
  }
}
