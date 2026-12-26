import {
  BadRequestException,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InternalSecretGuard } from 'src/auth/guards/internal-secret.guard';
import { API_CONTRACT } from 'src/common/api-contract';
import { AnalyticsRollupService } from './analytics-rollup.service';
import { AnalyticsService } from './analytics.service';
import { parseCompare, parseRange } from './range';

const A = API_CONTRACT.analytics;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RangeQuery = {
  days?: unknown;
  from?: unknown;
  to?: unknown;
  compare?: unknown;
};

function whole(
  raw: unknown,
  name: string,
  min: number,
  max: number,
  fallback: number,
) {
  if (raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw))
    throw new BadRequestException(`${name} must be ${min}-${max}.`);
  const n = Number(raw);
  if (n < min || n > max)
    throw new BadRequestException(`${name} must be ${min}-${max}.`);
  return n;
}

/**
 * ANL-01: the admin analytics dashboard's data. Only the FE server calls it
 * (X-Internal-Secret, no user token), after it checked that the caller is a
 * Payload CMS admin. Aggregates only; see AnalyticsService.
 */
@Controller('api/internal/analytics')
@UseGuards(InternalSecretGuard)
export class InternalAnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly rollups: AnalyticsRollupService,
  ) {}

  private async range(q: RangeQuery) {
    return {
      range: parseRange(q, await this.analytics.today()),
      compare: parseCompare(q.compare),
    };
  }

  @Get('growth')
  @Header('Cache-Control', 'no-store')
  async growth(@Query() q: RangeQuery) {
    const { range, compare } = await this.range(q);
    return {
      status: 'success',
      data: await this.analytics.growth(range, compare),
    };
  }

  @Get('engagement')
  @Header('Cache-Control', 'no-store')
  async engagement(@Query() q: RangeQuery) {
    const { range, compare } = await this.range(q);
    return {
      status: 'success',
      data: await this.analytics.engagement(range, compare),
    };
  }

  @Get('health')
  @Header('Cache-Control', 'no-store')
  async health(@Query() q: RangeQuery) {
    const { range, compare } = await this.range(q);
    return {
      status: 'success',
      data: await this.analytics.health(range, compare),
    };
  }

  @Get('feedback')
  @Header('Cache-Control', 'no-store')
  async feedback(
    @Query()
    q: RangeQuery & {
      category?: unknown;
      q?: unknown;
      offset?: unknown;
      limit?: unknown;
    },
  ) {
    const { range, compare } = await this.range(q);
    let category: string | null = null;
    if (q.category !== undefined && q.category !== '') {
      if (
        typeof q.category !== 'string' ||
        !(API_CONTRACT.feedback.categories as readonly string[]).includes(
          q.category,
        )
      )
        throw new BadRequestException('category is invalid.');
      category = q.category;
    }
    let text: string | null = null;
    if (q.q !== undefined && q.q !== '') {
      if (typeof q.q !== 'string' || q.q.length > A.feedbackQueryMax)
        throw new BadRequestException(
          `q is at most ${A.feedbackQueryMax} characters.`,
        );
      text = q.q.trim() || null;
    }
    return {
      status: 'success',
      data: await this.analytics.feedback(range, compare, {
        category,
        q: text,
        offset: whole(q.offset, 'offset', 0, 100_000, 0),
        limit: whole(
          q.limit,
          'limit',
          1,
          A.feedbackLimitMax,
          A.feedbackLimitDefault,
        ),
      }),
    };
  }

  @Post('feedback/:id/read')
  @HttpCode(200)
  async markRead(@Param('id') id: string) {
    if (!UUID.test(id) || !(await this.analytics.markRead(id)))
      throw new NotFoundException(A.messages.feedbackNotFound);
    return { status: 'success', data: { id, read: true } };
  }

  @Post('rollup')
  @HttpCode(200)
  async rollup() {
    return {
      status: 'success',
      data: { days: await this.rollups.scheduled() },
    };
  }
}
