import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from 'src/user/models/user.entity';
import { UserModule } from 'src/user/user.module';
import { AuthModule } from 'src/auth/auth.module';
import { UserIdentityEntity } from './models/user-identity.entity';
import { SocialService } from './social.service';
import { SocialStateService } from './social-state.service';
import {
  IdentitiesController,
  SocialAuthController,
  SocialDeleteController,
} from './social.controller';

/** FEAT-04a/04d: sign in with Google or Discord; Settings connections. */
@Module({
  imports: [
    TypeOrmModule.forFeature([UserIdentityEntity, UserEntity]),
    UserModule,
    AuthModule,
  ],
  providers: [SocialService, SocialStateService],
  controllers: [
    SocialAuthController,
    IdentitiesController,
    SocialDeleteController,
  ],
})
export class SocialModule {}
