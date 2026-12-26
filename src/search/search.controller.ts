import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { parseSearchQuery } from './search-query';
import { SearchService } from './search.service';
import { bumpUsage } from 'src/analytics/usage';

/** FEAT-20a: one search over the signed-in user's tasks and projects. */
@Controller('api/search')
@UseGuards(AuthorizeGuard)
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  /**
   * GET ?q=&limit= -> {status, data: API_CONTRACT.search.fields.result}.
   * A short or missing q answers empty lists; 400 for a q over queryMax or
   * a limit outside 1..limitMax.
   */
  @Get()
  async search(
    @AuthUserId() userId: string,
    @Query('q') q: unknown,
    @Query('limit') limit: unknown,
  ) {
    const query = parseSearchQuery(q, limit);
    // ANL-01: a count of search requests (the palette asks as one types).
    if (query.text !== '') bumpUsage('search');
    return {
      status: 'success',
      data: await this.searchService.search(userId, query),
    };
  }
}
