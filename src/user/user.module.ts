import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from './models/user.entity';
import { AuthModule } from 'src/auth/auth.module';
import { LoginAttemptsService } from 'src/auth/rate-limit/login-attempts.service';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { AccountMaintenanceService } from './account-maintenance.service';
import { RecoveryCodeEntity } from './models/recovery-code.entity';
import { RecoveryCodesService } from './recovery-codes.service';
import { RecoveryController } from './recovery.controller';
import { RecoverAttemptsService } from 'src/auth/rate-limit/recover-attempts.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, RecoveryCodeEntity]),
    AuthModule,
  ],
  providers: [
    UserService,
    LoginAttemptsService,
    AccountService,
    AccountMaintenanceService,
    RecoverAttemptsService,
    RecoveryCodesService,
  ],
  controllers: [UserController, AccountController, RecoveryController],
  exports: [UserService],
})
export class UserModule {}
