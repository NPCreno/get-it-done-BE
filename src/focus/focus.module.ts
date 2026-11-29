import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { TaskModule } from 'src/task/task.module';
import { FocusSessionEntity } from './models/focus-session.entity';
import { FocusController } from './focus.controller';
import { FocusService } from './focus.service';

/** R3a focus sessions (POST /api/focus-sessions). */
@Module({
  imports: [
    TypeOrmModule.forFeature([FocusSessionEntity]),
    AuthModule,
    TaskModule,
  ],
  providers: [FocusService],
  controllers: [FocusController],
})
export class FocusModule {}
