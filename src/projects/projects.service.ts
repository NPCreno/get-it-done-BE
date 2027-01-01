import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { OWNER_ONLY } from 'src/chat/chat-access.service';
import { InjectRepository } from '@nestjs/typeorm';
import { ProjectEntity, ProjectStatus } from './models/projects.entity';
import { LessThanOrEqual, Repository } from 'typeorm';
import { CreateProjectDto } from './dto/create-project-dto';
import {
  SaveDescriptionDto,
  SavedDescription,
} from 'src/task/dto/description-dto';
import { saveDescription } from 'src/task/task-description';
import { UpdateProjectDto } from './dto/update-project-dto';
import { TaskInstanceEntity } from 'src/task/models/taskInstance.entity';
import { TaskTemplateEntity } from 'src/task/models/taskTemplate.entity';
import { TaskQueryService } from 'src/task/task-query.service';
import { SanitizedProject } from './interfaces/sanitizedProject';
import { newId } from 'src/common/ids';
import { TrashService } from 'src/trash/trash.service';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly taskQueryService: TaskQueryService,
    @InjectRepository(ProjectEntity)
    private readonly projectsRepository: Repository<ProjectEntity>,
    @InjectRepository(TaskInstanceEntity)
    private readonly taskInstanceRepository: Repository<TaskInstanceEntity>,
    @InjectRepository(TaskTemplateEntity)
    private readonly taskTemplateRepository: Repository<TaskTemplateEntity>,
    private readonly trash: TrashService,
  ) {}

  async findOne(
    project_id: string,
    tokenUserId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    try {
      const project = await this.projectsRepository.findOne({
        where: { project_id },
      });
      if (!project) {
        throw new NotFoundException(`Project with ID ${project_id} not found`);
      }
      if (project.user_id !== tokenUserId) {
        throw new UnauthorizedException('Access denied: Not your data.');
      }
      return {
        status: 'success',
        message: 'Project fetched successfully',
        data: project,
        error: null,
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to find project',
        error: error,
      };
    }
  }

  async findAll(): Promise<ProjectEntity[]> {
    const projects = await this.projectsRepository.find();
    if (projects.length === 0) {
      throw new NotFoundException('No projects found');
    }
    return projects;
  }

  async findAllForUser(
    user_id: string,
    tokenUserId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: SanitizedProject[];
    error?: any;
  }> {
    try {
      const projects = await this.projectsRepository.find({
        where: { user: { user_id } },
        relations: ['user'],
        withDeleted: false,
      });

      const sanitizedProjects: SanitizedProject[] = [];

      for (const project of projects) {
        const startDate = new Date().toISOString();
        const endDate = new Date(
          new Date().setDate(new Date().getDate() + 1),
        ).toISOString();
        const tasks = await this.taskQueryService.getTasksByProj(
          tokenUserId,
          project.project_id,
          startDate,
          endDate,
          { withSubtasks: false },
        );

        // R3a: status and finishedAt are left out, so this list keeps its
        // exact old shape (the overview route carries them).
        const { user, taskInstances, status, finishedAt, ...rest } = project;

        sanitizedProjects.push({
          ...rest,
          task_count: tasks.length,
          task_completed: tasks.filter(
            (task) => task.status?.toLowerCase() === 'complete',
          ).length,
        });
      }

      return {
        status: 'success',
        message: 'Projects fetched successfully',
        data: sanitizedProjects,
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to fetch projects',
        error: error,
      };
    }
  }

  async findDueProjects(): Promise<ProjectEntity[]> {
    const projects = await this.projectsRepository.find({
      where: {
        due_date: LessThanOrEqual(new Date()),
      },
    });
    if (projects.length === 0) {
      throw new NotFoundException('No projects found');
    }
    return projects;
  }

  async createProject(
    projectDto: CreateProjectDto,
    userId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    try {
      // REF-14b: uuid id, no "is it free" lookup (unique constraint guards)
      const project_id = newId('PRJ');

      // Create and save the new project
      const project = this.projectsRepository.create({
        project_id,
        user_id: userId,
        title: projectDto.title,
        description: projectDto.description,
        color: projectDto.color,
        colorLabel: projectDto.colorLabel,
        due_date: projectDto.due_date,
      });

      const savedProject = await this.projectsRepository.save(project);

      return {
        status: 'success',
        message: 'Project created successfully',
        data: savedProject,
      };
    } catch (error: any) {
      console.error('Error creating project:', error);
      return {
        status: 'error',
        message: 'Failed to create project',
        error: error,
      };
    }
  }

  /** The project, for its owner only. */
  private async ownedProject(
    project_id: string,
    tokenUserId: string,
  ): Promise<ProjectEntity> {
    const project = await this.projectsRepository.findOne({
      where: { project_id },
    });
    if (!project) {
      throw new NotFoundException(`Project with ID ${project_id} not found`);
    }
    if (project.user_id !== tokenUserId) {
      // R3a: a member knows the project, so they get the owner-only 403;
      // anyone else keeps the old 401.
      if (await this.isLiveMember(project_id, tokenUserId))
        throw new ForbiddenException(OWNER_ONLY);
      throw new UnauthorizedException('Access denied: Not your data.');
    }
    return project;
  }

  /** FEAT-30: written only over the text the edit started from. */
  async saveDescription(
    project_id: string,
    dto: SaveDescriptionDto,
    tokenUserId: string,
  ): Promise<SavedDescription> {
    await this.ownedProject(project_id, tokenUserId);
    const { result } = await this.projectsRepository.manager.transaction((m) =>
      saveDescription(m, 'project', project_id, dto),
    );
    return result;
  }

  async updateOne(
    project_id: string,
    updateProjectsDto: UpdateProjectDto,
    tokenUserId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: ProjectEntity;
    error?: any;
  }> {
    const project = await this.ownedProject(project_id, tokenUserId);
    const changes: Record<string, unknown> = {};
    for (const key of [
      'title',
      'description',
      'color',
      'colorLabel',
      'due_date',
    ] as const) {
      if (updateProjectsDto[key] !== undefined)
        changes[key] = updateProjectsDto[key];
    }
    const status = updateProjectsDto.status;
    if (status !== undefined && status !== project.status) {
      changes.status = status;
      changes.finishedAt = finishedAtFor(status);
    }
    if (Object.keys(changes).length > 0) {
      await this.projectsRepository.update({ project_id }, changes);
    }
    const updatedProject = await this.projectsRepository.findOne({
      where: { project_id },
    });
    if (!updatedProject) throw new NotFoundException(`Updated user not found`);
    return {
      status: 'success',
      message: 'Project updated successfully',
      data: updatedProject,
    };
  }

  async softDeleteOne(
    project_id: string,
    tokenUserId: string,
  ): Promise<{
    status: string;
    message: string;
    data?: { project_id: string; trash_id: string };
    error?: any;
  }> {
    try {
      const project = await this.projectsRepository.findOne({
        where: { project_id },
      });
      if (!project) {
        throw new NotFoundException(`Project with ID ${project_id} not found`);
      }
      if (project.user_id !== tokenUserId) {
        throw new UnauthorizedException('Access denied: Not your data.');
      }
      // FEAT-21a: the project with its live templates and tasks goes to the
      // owner's trash in one transaction (rows deleted earlier keep theirs).
      const trashId = await this.projectsRepository.manager.transaction((m) =>
        this.trash.trashProject(m, project, tokenUserId),
      );

      const updatedProject = await this.projectsRepository.findOne({
        where: { project_id },
        withDeleted: true,
      });

      if (!updatedProject)
        throw new NotFoundException(`Updated user not found`);
      return {
        status: 'success',
        message: `Project with ID ${project_id} soft deleted successfully`,
        data: { project_id, trash_id: trashId },
        error: null,
      };
    } catch (error) {
      console.error('Error during soft delete:', error);
      throw new NotFoundException(`Project with ID ${project_id} not found`);
    }
  }

  async hardDeleteOne(
    project_id: string,
    tokenUserId: string,
  ): Promise<{
    status: string;
    message: string;
    error?: any;
  }> {
    try {
      const project = await this.projectsRepository.findOne({
        where: { project_id },
        withDeleted: true,
      });
      if (!project) {
        throw new NotFoundException(`Project with ID ${project_id} not found`);
      }
      if (project.user_id !== tokenUserId) {
        throw new UnauthorizedException('Access denied: Not your data.');
      }
      await this.projectsRepository.remove(project);
      return {
        status: 'success',
        message: 'Project deleted successfully',
      };
    } catch (error: any) {
      return {
        status: 'error',
        message: 'Failed to create task',
        error: error,
      };
    }
  }

  private async isLiveMember(projectId: string, userId: string) {
    const rows: unknown[] = await this.projectsRepository.query(
      `SELECT 1 FROM "project_members" m
         JOIN "project_entity" p ON p."project_id" = m."project_id"
        WHERE m."project_id" = $1 AND m."user_id" = $2
          AND p."deletedAt" IS NULL`,
      [projectId, userId],
    );
    return rows.length > 0;
  }

  /**
   * The caller's non-deleted projects (or one of them) with task counts over
   * all their non-deleted tasks. One aggregate query, newest project first.
   */
  async listWithCounts(
    userId: string,
    projectId?: string,
  ): Promise<ProjectWithCounts[]> {
    const params: unknown[] = [userId];
    let one = '';
    if (projectId !== undefined) {
      params.push(projectId);
      one = 'AND p."project_id" = $2';
    }
    const rows: ProjectWithCounts[] = await this.projectsRepository.query(
      `SELECT p."project_id", p."title", p."description", p."color",
              p."colorLabel", p."due_date", p."createdAt", p."status",
              count(t."id")::int AS "task_count",
              (count(t."id") FILTER (WHERE t."status" = 'Complete'))::int AS "tasks_completed"
         FROM "project_entity" p
         LEFT JOIN "task_instance_entity" t
           ON t."project_id" = p."project_id" AND t."deletedAt" IS NULL
        WHERE p."user_id" = $1 AND p."deletedAt" IS NULL ${one}
        GROUP BY p."id"
        ORDER BY p."createdAt" DESC, p."project_id"`,
      params,
    );
    return rows;
  }
}

export interface ProjectWithCounts {
  project_id: string;
  title: string | null;
  description: string | null;
  color: string | null;
  colorLabel: string | null;
  due_date: Date | null;
  createdAt: Date;
  status: ProjectStatus;
  task_count: number;
  tasks_completed: number;
}

/**
 * R3a: finishedAt for a status change (the status really changes). Moving to
 * finished stamps the database's now(); any other status clears it.
 */
export function finishedAtFor(status: ProjectStatus): (() => string) | null {
  return status === 'finished' ? () => 'now()' : null;
}
