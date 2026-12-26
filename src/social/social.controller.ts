import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { API_CONTRACT } from 'src/common/api-contract';
import { getClientIp } from 'src/auth/client-ip';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { SocialService } from './social.service';
import { SocialCallbackDto, SocialStartDto } from './dto/social.dto';
import { ProviderParamPipe } from './provider-param.pipe';
import type { SocialProvider } from './social-providers';

const M = API_CONTRACT.social.messages;

/**
 * FEAT-04a: sign in with Google or Discord. Public, reached through the FE
 * server routes with the attested client IP (like signup and login).
 */
@Controller('api/auth/social')
export class SocialAuthController {
  constructor(private readonly social: SocialService) {}

  @Get('providers')
  providers() {
    return {
      status: 'success' as const,
      data: { providers: this.social.providers() },
    };
  }

  @RateLimit('socialStart')
  @Post(':provider/start')
  @HttpCode(200)
  start(
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
    @Body() dto: SocialStartDto,
  ) {
    return {
      status: 'success' as const,
      data: this.social.start(
        provider,
        'login',
        null,
        dto.rememberMe === true,
        dto.ref ?? null,
        dto.campaign ?? null,
      ),
    };
  }

  @RateLimit('socialCallback')
  @Post(':provider/callback')
  @HttpCode(200)
  async callback(
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
    @Body() dto: SocialCallbackDto,
    @Req() req: Request,
  ) {
    return this.social.loginCallback(
      provider,
      dto.code,
      dto.state,
      getClientIp(req),
    );
  }
}

/**
 * FEAT-04d: the signed-in user's connected sign-ins (Settings). Always the
 * token's user; no id in the path.
 */
@Controller('api/users/me/identities')
@UseGuards(AuthorizeGuard)
export class IdentitiesController {
  constructor(private readonly social: SocialService) {}

  @Get()
  async list(@AuthUserId() userId: string) {
    return { status: 'success' as const, data: await this.social.list(userId) };
  }

  @RateLimit('socialLink')
  @Post(':provider/start')
  @HttpCode(200)
  start(
    @AuthUserId() userId: string,
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
  ) {
    return {
      status: 'success' as const,
      data: this.social.start(provider, 'link', userId, false),
    };
  }

  @RateLimit('socialLink')
  @Post(':provider/callback')
  @HttpCode(200)
  async callback(
    @AuthUserId() userId: string,
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
    @Body() dto: SocialCallbackDto,
  ) {
    return {
      status: 'success' as const,
      message: M.linked,
      data: await this.social.linkCallback(
        userId,
        provider,
        dto.code,
        dto.state,
      ),
    };
  }

  @Delete(':provider')
  async remove(
    @AuthUserId() userId: string,
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
  ) {
    return {
      status: 'success' as const,
      message: M.unlinked,
      data: await this.social.unlink(userId, provider),
    };
  }
}

/**
 * FEAT-04a: delete the account by signing in with a connected provider
 * again, for an account with no password (any account may use it). Start
 * makes a one-time state bound to the token user; the callback checks the
 * provider account is the connected one, then self-deletes like
 * POST /api/users/me/delete. Same limit as the password check.
 */
@Controller('api/users/me/delete')
@UseGuards(AuthorizeGuard)
export class SocialDeleteController {
  constructor(private readonly social: SocialService) {}

  @RateLimit('accountPassword')
  @Post(':provider/start')
  @HttpCode(200)
  start(
    @AuthUserId() userId: string,
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
  ) {
    return {
      status: 'success' as const,
      data: this.social.start(provider, 'delete', userId, false),
    };
  }

  @RateLimit('accountPassword')
  @Post(':provider')
  @HttpCode(200)
  async confirm(
    @AuthUserId() userId: string,
    @Param('provider', ProviderParamPipe) provider: SocialProvider,
    @Body() dto: SocialCallbackDto,
  ) {
    return {
      status: 'success' as const,
      data: await this.social.deleteCallback(
        userId,
        provider,
        dto.code,
        dto.state,
      ),
    };
  }
}
