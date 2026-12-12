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
import { PasswordResetTokenEntity } from './password-reset/password-reset-token.entity';
import { PasswordResetService } from './password-reset/password-reset.service';
import { PasswordResetController } from './password-reset/password-reset.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, PasswordResetTokenEntity]),
    AuthModule,
  ],
  providers: [
    UserService,
    LoginAttemptsService,
    AccountService,
    AccountMaintenanceService,
    PasswordResetService,
  ],
  controllers: [UserController, AccountController, PasswordResetController],
  exports: [UserService],
})
export class UserModule {}
