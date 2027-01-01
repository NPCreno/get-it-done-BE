import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import {
  BoardFiltersService,
  SavedBoardFilters,
} from './board-filters.service';
import { PutBoardFiltersDto } from './dto/board-filters-dto';
import { CreateProjectDto } from './dto/create-project-dto';
import { ProjectEntity } from './models/projects.entity';
import { AuthorizeGuard } from 'src/auth/guards/authorize.guard';
import { AdminOnlyGuard } from 'src/auth/guards/admin-only.guard';
import { SelfParam } from 'src/auth/guards/self-param.guard';
import { UpdateProjectDto } from './dto/update-project-dto';
import {
  SaveDescriptionDto,
  SavedDescription,
} from 'src/task/dto/description-dto';
import { SanitizedProject } from './interfaces/sanitizedProject';
import { AuthUserId } from 'src/auth/decorators/auth-user-id.decorator';
import { TimeZonePipe } from 'src/common/local-time';
import {
  ProjectOverviewService,
  ProjectsOverview,
  ProjectSummary,
} from './project-overview.service';

@Controller('api/projects')
export class ProjectsController {
  constructor(
    private projectsService: ProjectsService,
    private overviewService: ProjectOverviewService,
    private boardFilters: BoardFiltersService,
  ) {}

  /** R3a: the projects list. Declared before `:project_id` so it wins. */
  @UseGuards(AuthorizeGuard)
  @Get('overview')
  async overview(
    @AuthUserId() userId: string,
    @Query('tz', TimeZonePipe) tz: string,
  ): Promise<{ status: 'success'; data: ProjectsOverview }> {
    return {
      status: 'success',
      data: await this.overviewService.overview(userId, tz),
    };
  }

  /** R3a: the project page header; owner or member, else 404. */
  @UseGuards(AuthorizeGuard)
  @Get(':project_id/summary')
  async summary(
    @Param('project_id') project_id: string,
    @AuthUserId() userId: string,
    // Validated for the contract (400 on a bad zone); not used by the summary yet.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @Query('tz', TimeZonePipe) _tz: string,
  ): Promise<{ status: 'success'; data: ProjectSummary }> {
    return {
      status: 'success',
      data: await this.overviewService.summary(project_id, userId),
    };
  }

  /** FEAT-15a: my saved filters and sort for this board; owner or member, else 404. */
  @UseGuards(AuthorizeGuard)
  @Get(':project_id/filters')
  async getFilters(
    @Param('project_id') project_id: string,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedBoardFilters }> {
    return {
      status: 'success',
      data: await this.boardFilters.get(project_id, userId),
    };
  }

  /** FEAT-15a: replace my saved filters and sort for this board. */
  @UseGuards(AuthorizeGuard)
  @Put(':project_id/filters')
  async putFilters(
    @Param('project_id') project_id: string,
    @Body() dto: PutBoardFiltersDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedBoardFilters }> {
    return {
      status: 'success',
      data: await this.boardFilters.put(project_id, userId, dto),
    };
  }

  @UseGuards(AuthorizeGuard, AdminOnlyGuard)
  @Get('getAll')
  findAll(): Promise<ProjectEntity[]> {
    return this.projectsService.findAll();
  }

  @UseGuards(AuthorizeGuard, SelfParam('user_id'))
  @Get('getAll/:user_id')
  findAllForUser(@AuthUserId() userId: string): Promise<{
    status: string;
    message: string;
    data?: SanitizedProject[];
    error?: any;
  }> {
    return this.projectsService.findAllForUser(userId, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Get(':project_id')
  findOne(
    @Param('project_id') project_id: string,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    return this.projectsService.findOne(project_id, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Post('create')
  async create(
    @Body() dto: CreateProjectDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    return this.projectsService.createProject(dto, userId);
  }

  /** FEAT-30: saves the description unless it changed since (owner only). */
  @UseGuards(AuthorizeGuard)
  @Put(':project_id/description')
  async saveDescription(
    @Param('project_id') project_id: string,
    @Body() dto: SaveDescriptionDto,
    @AuthUserId() userId: string,
  ): Promise<{ status: 'success'; data: SavedDescription }> {
    return {
      status: 'success',
      data: await this.projectsService.saveDescription(project_id, dto, userId),
    };
  }

  @UseGuards(AuthorizeGuard)
  @Patch(':project_id')
  async update(
    @Param('project_id') project_id: string,
    @Body() updateProjectDto: UpdateProjectDto,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    return this.projectsService.updateOne(project_id, updateProjectDto, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Delete(':project_id')
  async softDeleteOne(
    @Param('project_id') project_id: string,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: { project_id: string; trash_id: string };
    error?: any;
  }> {
    return this.projectsService.softDeleteOne(project_id, userId);
  }

  @UseGuards(AuthorizeGuard)
  @Delete(':project_id/hard')
  async hardDeleteOne(
    @Param('project_id') project_id: string,
    @AuthUserId() userId: string,
  ): Promise<{
    status: string;
    message: string;
    error?: any;
  }> {
    return this.projectsService.hardDeleteOne(project_id, userId);
  }
}
