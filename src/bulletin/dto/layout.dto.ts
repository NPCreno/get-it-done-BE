import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { JSONB_SAFE_TEXT } from 'src/projects/dto/board-filters-dto';

const B = API_CONTRACT.bulletin;
const ID = new RegExp(B.idPattern);
const ID_MESSAGE = 'ids are 1 to 40 letters, digits, _ or -.';
const MAX_ROWS = B.grid.maxRows;

/**
 * Widget config: board {projectId}, note {text}, text {text, style, align,
 * color, card}; the rest send {}. Keys a type doesn't use are dropped.
 */
export class WidgetConfigDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  projectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(B.noteMax)
  @Matches(JSONB_SAFE_TEXT, {
    message: 'text has a character that cannot be saved.',
  })
  text?: string;

  @IsOptional()
  @IsIn(B.textStyles)
  style?: (typeof B.textStyles)[number];

  @IsOptional()
  @IsIn(B.textAligns)
  align?: (typeof B.textAligns)[number];

  @IsOptional()
  @IsIn(B.textColors)
  color?: (typeof B.textColors)[number];

  @IsOptional()
  @IsBoolean()
  card?: boolean;
}

/** API_CONTRACT.bulletin.fields.widget */
export class WidgetDto {
  @IsString()
  @Matches(ID, { message: ID_MESSAGE })
  id!: string;

  @IsIn(B.widgetTypes)
  type!: (typeof B.widgetTypes)[number];

  @IsInt()
  @Min(0)
  @Max(B.grid.cols - 1)
  x!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_ROWS - 1)
  y!: number;

  @IsInt()
  @Min(1)
  @Max(B.grid.cols)
  w!: number;

  @IsInt()
  @Min(1)
  @Max(MAX_ROWS)
  h!: number;

  @IsObject()
  @ValidateNested()
  @Type(() => WidgetConfigDto)
  config!: WidgetConfigDto;
}

/** API_CONTRACT.bulletin.fields.phoneItem */
export class PhoneItemDto {
  @IsString()
  @Matches(ID, { message: ID_MESSAGE })
  id!: string;

  @IsIn(B.phoneSizes)
  size!: (typeof B.phoneSizes)[number];

  @IsBoolean()
  hidden!: boolean;
}

/** API_CONTRACT.bulletin.fields.background */
export class BackgroundDto {
  @IsIn(B.backgroundKinds)
  kind!: (typeof B.backgroundKinds)[number];

  @IsString()
  @MaxLength(100)
  value!: string;

  @IsBoolean()
  soften!: boolean;
}

/** API_CONTRACT.bulletin.fields.sticker */
export class StickerDto {
  @IsString()
  @Matches(ID, { message: ID_MESSAGE })
  id!: string;

  @IsString()
  @MaxLength(100)
  uploadId!: string;

  @IsInt()
  @Min(-B.sticker.overhang)
  @Max(B.grid.width)
  x!: number;

  @IsInt()
  @Min(-B.sticker.overhang)
  @Max(MAX_ROWS * (B.grid.rowHeight + B.grid.gap))
  y!: number;

  @IsInt()
  @Min(B.sticker.minSize)
  @Max(B.sticker.maxSize)
  size!: number;

  @IsInt()
  @Min(-B.sticker.rotateMax)
  @Max(B.sticker.rotateMax)
  rotate!: number;

  @IsInt()
  @Min(-B.sticker.zMax)
  @Max(B.sticker.zMax)
  @NotEquals(0, { message: 'z is never 0 (0 is the widgets layer).' })
  z!: number;
}

/**
 * PUT /api/dashboard/layout (FEAT-16a): replaces the layout. `version` is
 * the one last read; a newer stored version answers 409. Cross-item rules
 * (sizes per type, overlaps, references) are in layout-rules.ts.
 */
export class PutLayoutDto {
  @IsArray()
  @ArrayMaxSize(B.maxWidgets)
  @ValidateNested({ each: true })
  @Type(() => WidgetDto)
  wide!: WidgetDto[];

  @IsArray()
  @ArrayMaxSize(B.maxWidgets)
  @ValidateNested({ each: true })
  @Type(() => PhoneItemDto)
  phone!: PhoneItemDto[];

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BackgroundDto)
  background!: BackgroundDto | null;

  @IsArray()
  @ArrayMaxSize(B.maxStickers)
  @ValidateNested({ each: true })
  @Type(() => StickerDto)
  stickers!: StickerDto[];

  @IsInt()
  @Min(0)
  version!: number;
}
