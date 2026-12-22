import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { DashboardLayoutEntity } from './models/dashboard-layout.entity';
import { UserUploadEntity } from './models/user-upload.entity';
import {
  DashboardLayoutController,
  InternalUploadsController,
  UploadsController,
} from './bulletin.controller';
import { DashboardLayoutService } from './dashboard-layout.service';
import { UploadsService } from './uploads.service';

/** FEAT-16a/b bulletin dashboard: saved layout and uploaded images. */
@Module({
  imports: [
    TypeOrmModule.forFeature([DashboardLayoutEntity, UserUploadEntity]),
    AuthModule,
  ],
  providers: [DashboardLayoutService, UploadsService],
  controllers: [
    DashboardLayoutController,
    UploadsController,
    InternalUploadsController,
  ],
})
export class BulletinModule {}
