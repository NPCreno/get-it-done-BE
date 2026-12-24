import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { trimBody } from 'src/chat/dto/send-message.dto';

const F = API_CONTRACT.feedback;
export type FeedbackCategory = (typeof F.categories)[number];

/** FEAT-06: POST /api/feedback (API_CONTRACT.feedback.fields.body). */
export class CreateFeedbackDto {
  @IsIn(F.categories)
  category!: FeedbackCategory;

  /** 3 to 2,000 characters after trimming. NUL is refused (Postgres rejects it). */
  @Transform(trimBody)
  @IsString()
  @MinLength(F.messageMin)
  @MaxLength(F.messageMax)
  // eslint-disable-next-line no-control-regex -- NUL is the character refused
  @Matches(/^[^\u0000]*$/, {
    message: 'message must not contain NUL characters',
  })
  message!: string;

  /** The app path it was sent from (`/dashboard`), no host, no spaces. */
  @IsOptional()
  @IsString()
  @MaxLength(F.pageMax)
  // eslint-disable-next-line no-control-regex -- NUL is the character refused
  @Matches(/^\/[^\s\u0000]*$/, { message: 'page must be an app path' })
  page?: string;
}
