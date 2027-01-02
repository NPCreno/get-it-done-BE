import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AddLinksDto, LinkChoicesDto, LinkIdsDto } from './dto/link-dto';
import { TaskLinkService } from './task-link.service';

const ok = <T>(data: T) => ({ status: 'success' as const, data });

/** FEAT-32: what comes after what (API_CONTRACT.links). */
@Controller('api/task-links')
@UseGuards(AuthorizeGuard)
export class TaskLinkController {
  constructor(private readonly links: TaskLinkService) {}

  @Post()
  async add(@Body() dto: AddLinksDto, @AuthUserId() userId: string) {
    return ok({ links: await this.links.add(userId, dto.links) });
  }

  @Post('remove')
  @HttpCode(200)
  async remove(@Body() dto: LinkIdsDto, @AuthUserId() userId: string) {
    return ok({ ids: await this.links.remove(userId, dto.ids) });
  }

  @Post('restore')
  @HttpCode(200)
  async restore(@Body() dto: LinkIdsDto, @AuthUserId() userId: string) {
    return ok({ ids: await this.links.restore(userId, dto.ids) });
  }

  @Post('choices')
  @HttpCode(200)
  async choices(@Body() dto: LinkChoicesDto, @AuthUserId() userId: string) {
    return ok({
      tasks: await this.links.choices(userId, dto.tasks, dto.q ?? ''),
    });
  }
}
