import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { RecordClashDto } from './dto/task-sync-dto';
import { TaskSyncService } from './task-sync.service';

const ok = <T>(data: T) => ({ status: 'success' as const, data });

/** FEAT-35: changes made offline, on their way back (API_CONTRACT.sync). */
@Controller('api/task-sync')
@UseGuards(AuthorizeGuard)
export class TaskSyncController {
  constructor(private readonly sync: TaskSyncService) {}

  @Get(':task_id')
  async now(@Param('task_id') taskId: string, @AuthUserId() userId: string) {
    return ok(await this.sync.now(taskId, userId));
  }

  @Post(':task_id/clash')
  @HttpCode(200)
  async clash(
    @Param('task_id') taskId: string,
    @Body() dto: RecordClashDto,
    @AuthUserId() userId: string,
  ) {
    await this.sync.recordClash(taskId, dto, userId);
    return ok(null);
  }

  @Post(':task_id/restore')
  @HttpCode(200)
  async restore(
    @Param('task_id') taskId: string,
    @AuthUserId() userId: string,
  ) {
    await this.sync.restore(taskId, userId);
    return ok(null);
  }
}
