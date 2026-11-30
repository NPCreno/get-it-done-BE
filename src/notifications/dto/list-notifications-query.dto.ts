import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

export class ListNotificationsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(API_CONTRACT.limits.notificationsPageMax)
  limit?: number;

  /** R4a: `unread` lists unread rows only; unread_count is the same either way. */
  @IsOptional()
  @IsIn([...API_CONTRACT.notifications.filters])
  filter?: (typeof API_CONTRACT.notifications.filters)[number];

  /** Opaque; produced by a previous response's next_cursor. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;
}
