import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { InternalSecretGuard } from 'src/auth/guards/internal-secret.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { API_CONTRACT } from 'src/common/api-contract';
import { TrashListItem, TrashRestored, TrashService } from './trash.service';

/**
 * FEAT-21a. The signed-in user's trash: list, restore, delete forever. Only
 * entries they deleted; anything else is the same 404 as a missing entry.
 */
@Controller('api/trash')
@UseGuards(AuthorizeGuard)
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  async list(@AuthUserId() userId: string): Promise<{
    status: 'success';
    data: { items: TrashListItem[]; days: number };
  }> {
    return {
      status: 'success',
      data: {
        items: await this.trash.list(userId),
        days: API_CONTRACT.trash.days,
      },
    };
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Param('id') id: string,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; message: string; data: TrashRestored }> {
    return {
      status: 'success',
      message: API_CONTRACT.trash.messages.restored,
      data: await this.trash.restore(id, userId),
    };
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; message: string; data: { id: string } }> {
    return {
      status: 'success',
      message: API_CONTRACT.trash.messages.deleted,
      data: await this.trash.deleteForever(id, userId),
    };
  }
}

/**
 * FEAT-21a. The FE server's daily cron (X-Internal-Secret only, no user
 * token): runs the 30-day purge, since Render's free instance sleeps through
 * most of the hourly runs.
 */
@Controller('api/internal/trash')
@UseGuards(InternalSecretGuard)
export class InternalTrashController {
  constructor(private readonly trash: TrashService) {}

  @Post('purge')
  @HttpCode(200)
  async purge(): Promise<{ status: 'success'; data: { purged: number } }> {
    return { status: 'success', data: { purged: await this.trash.purge() } };
  }
}
