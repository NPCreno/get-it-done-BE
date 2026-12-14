import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { hasValidInternalSecret } from 'src/auth/client-ip';
import { API_CONTRACT } from 'src/common/api-contract';
import { DashboardLayoutService } from './dashboard-layout.service';
import { PutLayoutDto } from './dto/layout.dto';
import { CreateUploadDto } from './dto/upload.dto';
import { Layout } from './layout-rules';
import { UploadOut, UploadsService } from './uploads.service';

/** FEAT-16a: the bulletin layout (API_CONTRACT.bulletin). */
@Controller('api/dashboard/layout')
@UseGuards(AuthorizeGuard)
export class DashboardLayoutController {
  constructor(private readonly layouts: DashboardLayoutService) {}

  @Get()
  async get(
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: Layout }> {
    return { status: 'success', data: await this.layouts.get(userId) };
  }

  @Put()
  async put(
    @Body() dto: PutLayoutDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: Layout }> {
    return { status: 'success', data: await this.layouts.put(userId, dto) };
  }
}

/**
 * FEAT-16b: sticker and background images. Listing is open to the user;
 * creating and deleting need the FE server route's X-Internal-Secret, since
 * the route is what checks and stores (or removes) the file itself.
 */
@Controller('api/uploads')
@UseGuards(AuthorizeGuard)
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  private internalOnly(req: Request): void {
    if (!hasValidInternalSecret(req))
      throw new ForbiddenException(
        API_CONTRACT.bulletin.messages.uploadInternalOnly,
      );
  }

  @Get()
  async list(
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: UploadOut[] }> {
    return { status: 'success', data: await this.uploads.list(userId) };
  }

  @Post()
  async create(
    @Body() dto: CreateUploadDto,
    @AuthUserId() userId: string,
    @Req() req: Request,
  ): Promise<{ status: 'success'; data: UploadOut }> {
    this.internalOnly(req);
    return { status: 'success', data: await this.uploads.create(userId, dto) };
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @AuthUserId() userId: string,
    @Req() req: Request,
  ): Promise<{ status: 'success'; data: { url: string } }> {
    this.internalOnly(req);
    return { status: 'success', data: await this.uploads.remove(userId, id) };
  }
}
