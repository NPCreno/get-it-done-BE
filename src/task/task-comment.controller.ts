import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import {
  AddCommentDto,
  CommentFilterDto,
  EditCommentDto,
  ListCommentsQueryDto,
  ReadCommentsDto,
} from './dto/comment-dto';
import { TaskCommentService } from './task-comment.service';

const ok = <T>(data: T) => ({ status: 'success' as const, data });

/** FEAT-29: comments and activity on a task. Who may do what is in the service. */
@Controller('api/task-comments')
@UseGuards(AuthorizeGuard)
export class TaskCommentController {
  constructor(private readonly comments: TaskCommentService) {}

  @Put('filter')
  async setFilter(@Body() dto: CommentFilterDto, @AuthUserId() userId: string) {
    return ok(await this.comments.setFilter(userId, dto.filter));
  }

  @Get('task/:task_id')
  async timeline(
    @Param('task_id') taskId: string,
    @Query() query: ListCommentsQueryDto,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.timeline(taskId, userId, query));
  }

  @RateLimit('taskComment')
  @Post('task/:task_id')
  async add(
    @Param('task_id') taskId: string,
    @Body() dto: AddCommentDto,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.add(taskId, userId, dto));
  }

  @Post('task/:task_id/read')
  @HttpCode(200)
  async markRead(
    @Param('task_id') taskId: string,
    @Body() dto: ReadCommentsDto,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.markRead(taskId, userId, dto.comment_id));
  }

  @RateLimit('taskComment')
  @Patch(':id')
  async edit(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: EditCommentDto,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.edit(id, userId, dto));
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.remove(id, userId));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Param('id', new ParseUUIDPipe()) id: string,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.comments.restore(id, userId));
  }
}
