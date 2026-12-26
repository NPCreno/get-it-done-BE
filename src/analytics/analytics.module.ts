import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DailyCounterEntity } from './models/daily-counter.entity';
import { DailyStatEntity } from './models/daily-stat.entity';
import { JobRunEntity } from './models/job-run.entity';
import { UsageService } from './usage.service';
import { AnalyticsRollupService } from './analytics-rollup.service';
import { AnalyticsService } from './analytics.service';
import { InternalAnalyticsController } from './analytics.controller';

/**
 * ANL-01: usage counters (installed as the `usage.ts` sink), the nightly
 * rollup and the internal routes the admin dashboard reads. Global so the
 * sink is up before any request.
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DailyCounterEntity,
      DailyStatEntity,
      JobRunEntity,
    ]),
  ],
  providers: [UsageService, AnalyticsRollupService, AnalyticsService],
  controllers: [InternalAnalyticsController],
  exports: [UsageService, AnalyticsRollupService],
})
export class AnalyticsModule {}
