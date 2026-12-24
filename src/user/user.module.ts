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
import { MailModule } from 'src/mail/mail.module';
import { PasswordResetTokenEntity } from './models/password-reset-token.entity';
import { PasswordResetService } from './password-reset.service';
import { PasswordResetController } from './password-reset.controller';
import { EmailVerificationTokenEntity } from './models/email-verification-token.entity';
import { EmailVerificationService } from './email-verification.service';
import {
  AccountEmailVerificationController,
  VerifyEmailController,
} from './email-verification.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      RecoveryCodeEntity,
      PasswordResetTokenEntity,
      EmailVerificationTokenEntity,
    ]),
    AuthModule,
    MailModule,
  ],
  providers: [
    UserService,
    LoginAttemptsService,
    AccountService,
    AccountMaintenanceService,
    RecoverAttemptsService,
    RecoveryCodesService,
    PasswordResetService,
    EmailVerificationService,
  ],
  controllers: [
    UserController,
    AccountController,
    RecoveryController,
    PasswordResetController,
    AccountEmailVerificationController,
    VerifyEmailController,
  ],
  exports: [UserService, AccountService, EmailVerificationService],
})
export class UserModule {}
