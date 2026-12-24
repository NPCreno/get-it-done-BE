import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { RateLimit } from 'src/auth/rate-limit/rate-limit.decorator';
import { API_CONTRACT } from 'src/common/api-contract';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { FeedbackCreatedOut, FeedbackService } from './feedback.service';

/**
 * FEAT-06. POST stores one piece of feedback from the signed-in user (always
 * the token's user). `@RateLimit('feedback')`: 10 an hour per token user;
 * AuthorizeGuard runs first (class level) so the limit keys on the user.
 */
@Controller('api/feedback')
@UseGuards(AuthorizeGuard)
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @RateLimit('feedback')
  @Post()
  @HttpCode(201)
  async create(
    @Body() dto: CreateFeedbackDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: 'success';
    message: string;
    data: FeedbackCreatedOut;
  }> {
    return {
      status: 'success',
      message: API_CONTRACT.feedback.messages.received,
      data: await this.feedback.create(userId, dto),
    };
  }
}
