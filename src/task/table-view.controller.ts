import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { SaveTableViewDto } from './dto/table-view-dto';
import { SavedTableView, TableViewService } from './table-view.service';

/** FEAT-27: how I left each of my tables. */
@Controller('api/table-views')
@UseGuards(AuthorizeGuard)
export class TableViewController {
  constructor(private readonly views: TableViewService) {}

  @Get()
  async all(
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedTableView[] }> {
    return { status: 'success', data: await this.views.all(userId) };
  }

  @Put()
  async save(
    @Body() dto: SaveTableViewDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedTableView }> {
    return { status: 'success', data: await this.views.save(userId, dto) };
  }
}
