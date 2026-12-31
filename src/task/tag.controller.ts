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
import { OptionalTimeZonePipe } from 'src/common/local-time';
import { MergeTagDto, SaveTagFilterDto, UpdateTagDto } from './dto/tag-dto';
import { StarredTaskRow } from './interfaces/taskInstanceResponse';
import { TaskStarService } from './task-star.service';
import { Tag, TagFilter, TaskTagService } from './task-tag.service';

type Ok<T> = Promise<{ status: 'success'; data: T }>;

/** FEAT-26: my own tags. A task gets them with PUT /api/tasks/:task_id/tags. */
@Controller('api/tags')
@UseGuards(AuthorizeGuard)
export class TagController {
  constructor(
    private readonly tags: TaskTagService,
    private readonly lists: TaskStarService,
  ) {}

  @Get()
  async all(
    @AuthUserId() userId: string,
  ): Ok<{ tags: Tag[]; filters: TagFilter[] }> {
    return { status: 'success', data: await this.tags.all(userId) };
  }

  @Put('filters')
  async saveFilter(
    @Body() dto: SaveTagFilterDto,
    @AuthUserId() userId: string,
  ): Ok<TagFilter> {
    return { status: 'success', data: await this.tags.saveFilter(userId, dto) };
  }

  /** Every open task with this tag, across projects. */
  @Get(':id/tasks')
  async tasks(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUserId() userId: string,
    @Query('tz', OptionalTimeZonePipe) tz?: string,
  ): Ok<StarredTaskRow[]> {
    const data = await this.lists.listTagged(id, userId, tz);
    return { status: 'success', data };
  }

  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTagDto,
    @AuthUserId() userId: string,
  ): Ok<Tag> {
    return { status: 'success', data: await this.tags.update(id, dto, userId) };
  }

  @Post(':id/merge')
  @HttpCode(200)
  async merge(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MergeTagDto,
    @AuthUserId() userId: string,
  ): Ok<Tag> {
    const data = await this.tags.merge(id, dto.into, userId);
    return { status: 'success', data };
  }

  @Delete(':id')
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUserId() userId: string,
  ): Ok<{ id: string }> {
    return { status: 'success', data: await this.tags.remove(id, userId) };
  }
}
