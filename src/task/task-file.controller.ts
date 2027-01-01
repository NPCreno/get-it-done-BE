import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { hasValidInternalSecret } from 'src/auth/client-ip';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { API_CONTRACT } from 'src/common/api-contract';
import { AddFileDto } from './dto/file-dto';
import { TaskFileService } from './task-file.service';

const ok = <T>(data: T) => ({ status: 'success' as const, data });

/**
 * FEAT-31: files on a task. Adding one, and where its bytes are, are for the
 * FE server route only (X-Internal-Secret): it stores, checks and answers them.
 */
@Controller('api/task-files')
@UseGuards(AuthorizeGuard)
export class TaskFileController {
  constructor(private readonly files: TaskFileService) {}

  private internalOnly(req: Request): void {
    if (!hasValidInternalSecret(req))
      throw new ForbiddenException(
        API_CONTRACT.bulletin.messages.uploadInternalOnly,
      );
  }

  @Get()
  async mine(@AuthUserId() userId: string) {
    return ok(await this.files.mine(userId));
  }

  @Get('task/:task_id')
  async list(@Param('task_id') taskId: string, @AuthUserId() userId: string) {
    return ok(await this.files.list(taskId, userId));
  }

  @RateLimit('taskFile')
  @Post()
  async add(
    @Body() dto: AddFileDto,
    @AuthUserId() userId: string,
    @Req() req: Request,
  ) {
    this.internalOnly(req);
    return ok(await this.files.add(userId, dto));
  }

  @Get(':id/source')
  async source(
    @Param('id', new ParseUUIDPipe()) id: string,
    @AuthUserId() userId: string,
    @Req() req: Request,
  ) {
    this.internalOnly(req);
    return ok(await this.files.source(id, userId));
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @AuthUserId() userId: string,
  ) {
    return ok(await this.files.remove(id, userId));
  }
}
