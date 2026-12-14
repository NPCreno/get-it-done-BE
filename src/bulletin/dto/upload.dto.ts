import {
  IsIn,
  IsInt,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';

const B = API_CONTRACT.bulletin;
const MAX_BYTES = B.uploadLimits.background.bytes;
const MAX_PIXELS = B.uploadLimits.background.pixels;

/**
 * POST /api/uploads (FEAT-16b), from the FE server route only, after it
 * checked and stored the file. Per-kind limits and the URL's host and path
 * are checked in UploadsService.
 */
export class CreateUploadDto {
  @IsIn(B.uploadKinds)
  kind!: (typeof B.uploadKinds)[number];

  @IsString()
  @MaxLength(500)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  url!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_BYTES)
  bytes!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_PIXELS)
  width!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_PIXELS)
  height!: number;
}
