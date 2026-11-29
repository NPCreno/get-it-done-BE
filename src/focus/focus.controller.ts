import { Body, Controller, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { CreateFocusSessionDto } from './dto/create-focus-session.dto';
import { FocusService, FocusSessionOut } from './focus.service';

/**
 * R3a. POST stores one finished focus session: 201 when new, 200 with the
 * stored row when the clientId was seen before. No rate-limit group: there
 * is no default throttler and the plan adds no rule (the route is
 * authenticated and a repeat stores nothing).
 */
@Controller('api/focus-sessions')
@UseGuards(AuthorizeGuard)
export class FocusController {
  constructor(private readonly focus: FocusService) {}

  @Post()
  async create(
    @Body() dto: CreateFocusSessionDto,
    @AuthUserId() userId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ status: 'success'; data: FocusSessionOut }> {
    const { created, session } = await this.focus.record(userId, dto);
    res.status(created ? 201 : 200);
    return { status: 'success', data: session };
  }
}
