import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { FeedbackEntity } from './models/feedback.entity';

/** API_CONTRACT.feedback.fields.created */
export interface FeedbackCreatedOut {
  id: string;
  createdAt: string;
}

/**
 * FEAT-06: stores one piece of feedback for the token's user. Logs the id
 * and the category only, never the message or the page.
 */
@Injectable()
export class FeedbackService {
  private readonly logger = new Logger(FeedbackService.name);

  constructor(
    @InjectRepository(FeedbackEntity)
    private readonly repo: Repository<FeedbackEntity>,
  ) {}

  async create(
    userId: string,
    dto: CreateFeedbackDto,
  ): Promise<FeedbackCreatedOut> {
    const row = await this.repo.save(
      this.repo.create({
        user_id: userId,
        category: dto.category,
        message: dto.message,
        page: dto.page ?? null,
      }),
    );
    this.logger.log(`feedback received id=${row.id} category=${row.category}`);
    return { id: row.id, createdAt: row.createdAt.toISOString() };
  }
}
