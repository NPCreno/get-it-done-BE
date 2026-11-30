import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { TokenFamily } from 'src/auth/decorators/token-family.decorator';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { AccountService, PreferencesDto } from './account.service';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  UpdatePreferencesDto,
} from './dto/account.dto';

/**
 * R4a: the signed-in user's own account. Always the token's user; there is
 * no id in the path. Responses are `{ status: 'success', data }`.
 */
@Controller('api/users/me')
@UseGuards(AuthorizeGuard)
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('preferences')
  async getPreferences(
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: PreferencesDto }> {
    return {
      status: 'success',
      data: await this.account.getPreferences(userId),
    };
  }

  @Patch('preferences')
  async updatePreferences(
    @AuthUserId() userId: string,
    @Body() dto: UpdatePreferencesDto,
  ): Promise<{ status: 'success'; data: PreferencesDto }> {
    return {
      status: 'success',
      data: await this.account.updatePreferences(userId, dto),
    };
  }

  @RateLimit('accountPassword')
  @Post('password')
  @HttpCode(200)
  async changePassword(
    @AuthUserId() userId: string,
    @TokenFamily() family: string | undefined,
    @Body() dto: ChangePasswordDto,
  ) {
    return {
      status: 'success' as const,
      data: await this.account.changePassword(userId, dto, family),
    };
  }

  @RateLimit('accountPassword')
  @Post('delete')
  @HttpCode(200)
  async deleteAccount(
    @AuthUserId() userId: string,
    @Body() dto: DeleteAccountDto,
  ) {
    return {
      status: 'success' as const,
      data: await this.account.deleteSelf(userId, dto),
    };
  }
}
