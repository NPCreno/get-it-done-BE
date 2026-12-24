import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { FeedbackEntity } from './models/feedback.entity';
import { FeedbackController } from './feedback.controller';
import { FeedbackService } from './feedback.service';

/** FEAT-06 in-app feedback (POST /api/feedback). */
@Module({
  imports: [TypeOrmModule.forFeature([FeedbackEntity]), AuthModule],
  providers: [FeedbackService],
  controllers: [FeedbackController],
})
export class FeedbackModule {}
