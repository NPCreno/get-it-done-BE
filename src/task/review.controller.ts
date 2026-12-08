import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { SelfParam } from 'src/auth/guards/self-param.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { OptionalTimeZonePipe } from 'src/common/local-time';
import { parseMonth } from './local-days';
import { MonthReviewService } from './month-review.service';

/** RD-5a (board 19): reviews of the signed-in user's own work. */
@Controller('api/review')
export class ReviewController {
  constructor(private readonly review: MonthReviewService) {}

  /**
   * "Month in review" (API_CONTRACT.review.fields.month). `month` and `tz`
   * as R6a's month route: 400 `month must be YYYY-MM.`, 400 `month can't be
   * in the future.`, 400 for an unknown tz.
   */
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
      data: await this.review.month(userId, m, tz),
    };
  }
}
