import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

/** FEAT-20a global search (`GET /api/search`). */
@Module({
  imports: [AuthModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
