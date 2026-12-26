import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from './user/user.module';
import { AuthModule } from './auth/auth.module';
import { ProjectsModule } from './projects/projects.module';
import { TaskModule } from './task/task.module';
import { ScheduleModule } from '@nestjs/schedule';
import { NotificationsModule } from './notifications/notifications.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { RateLimitModule } from './auth/rate-limit/rate-limit-config.module';
import { ChatModule } from './chat/chat.module';
import { TokensModule } from './tokens/tokens.module';
import { McpModule } from './mcp/mcp.module';
import { OAuthModule } from './oauth/oauth.module';
import { FocusModule } from './focus/focus.module';
import { BulletinModule } from './bulletin/bulletin.module';
import { SocialModule } from './social/social.module';
import { FeedbackModule } from './feedback/feedback.module';
import { SearchModule } from './search/search.module';
import { TrashModule } from './trash/trash.module';
import { AnalyticsModule } from './analytics/analytics.module';
@Module({
  imports: [
    RateLimitModule,
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      autoLoadEntities: true,
      // Only local Compose development may opt into automatic schema changes.
      // Staging and production must run explicit TypeORM migrations instead.
      synchronize: process.env.DATABASE_SYNCHRONIZE === 'true',
    }),
    UserModule,
    AuthModule,
    ProjectsModule,
    TaskModule,
    NotificationsModule,
    ChatModule,
    TokensModule,
    OAuthModule,
    McpModule,
    FocusModule,
    BulletinModule,
    SocialModule,
    FeedbackModule,
    SearchModule,
    TrashModule,
    AnalyticsModule,
    EventEmitterModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
