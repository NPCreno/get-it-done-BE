import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { AddFileDto } from './dto/file-dto';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import { commentSeen } from './task-comment-sql';
import { fileOn, fileOrder, fileSeen } from './task-file-sql';

const F = API_CONTRACT.files;

/** API_CONTRACT.files.fields.file */
export interface TaskFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  user_id: string;
  username: string;
  created_at: Date;
  comment_id: string | null;
  can_remove: boolean;
}

export interface Storage {
  used: number;
  limit: number;
}

/** API_CONTRACT.files.fields.stored */
export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  created_at: Date;
  task_id: string | null;
  task_title: string | null;
  project_id: string | null;
  /** In someone's trash: it still counts. */
  trashed: boolean;
}

export interface FileRow {
  id: string;
  user_id: string;
  name: string;
  mime: string;
  bytes: number;
  url: string;
  in_comment: boolean;
  comment_id: string | null;
  on_task: string | null;
}

/**
 * The file must be where only the FE server route puts a task's files: this
 * user's folder of the store, or (a computer without one) of the local disk.
 * Pure, unit tested.
 */
export function fileUrlError(url: string, userId: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'url is not a valid address.';
  }
  const ours =
    u.protocol === 'https:'
      ? u.hostname.endsWith(API_CONTRACT.bulletin.uploadHostSuffix)
      : u.protocol === 'local:' && u.hostname === 'files';
  if (!ours || u.username || u.password || u.port || u.search || u.hash)
    return 'url is not in the file store.';
  const folder = `/${F.pathPrefix}/${encodeURIComponent(userId)}/`;
  if (
    url.includes('..') ||
    !u.pathname.startsWith(folder) ||
    u.pathname.length <= folder.length
  )
    return 'url is not in your folder.';
  return null;
}

/**
 * FEAT-31: files on a task. Whoever may use the task may see and add them; who
 * added one, or the project's owner, may remove it (to their trash).
 */
@Injectable()
export class TaskFileService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
  ) {}

  async list(
    taskId: string,
    userId: string,
  ): Promise<{ files: TaskFile[]; storage: Storage }> {
    const m = this.dataSource.manager;
    await this.access.assertCanUseTask(taskId, userId);
    return {
      files: await this.read(m, taskId, userId),
      storage: await this.storage(m, userId),
    };
  }

  /** Sent again after a lost answer, it is the same file. */
  async add(userId: string, dto: AddFileDto): Promise<TaskFile> {
    const wrong = fileUrlError(dto.url, userId);
    if (wrong) throw new BadRequestException(wrong);
    const { file, projectId } = await this.dataSource.transaction(async (m) => {
      const task = await this.access.assertCanUseTask(dto.task_id, userId, {
        manager: m,
      });
      // Two at once can't both take the last place, or the last bytes.
      for (const key of [`user:${userId}`, `task:${dto.task_id}`])
        await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `task_files:${key}`,
        ]);
      const [there]: { user_id: string; url: string }[] = await m.query(
        `SELECT "user_id", "url" FROM "task_files" WHERE "id" = $1`,
        [dto.id],
      );
      if (there && (there.user_id !== userId || there.url !== dto.url))
        throw new BadRequestException(F.messages.idTaken);
      if (!there) {
        await this.assertRoom(m, dto, userId);
        await m.query(
          `INSERT INTO "task_files"
             ("id", "task_id", "template_id", "added_on", "user_id", "in_comment",
              "name", "mime", "bytes", "width", "height", "url", "created_at")
           SELECT $1, CASE WHEN t."templateId" IS NULL THEN t."task_id" END,
                  t."templateId", t."task_id", $3, $4, $5, $6, $7, $8, $9, $10,
                  clock_timestamp()
             FROM "task_instance_entity" t WHERE t."task_id" = $2`,
          [
            dto.id,
            dto.task_id,
            userId,
            dto.in_comment ?? false,
            dto.name,
            dto.mime,
            dto.bytes,
            dto.width ?? null,
            dto.height ?? null,
            dto.url,
          ],
        );
      }
      const [file]: TaskFile[] = await m.query(
        `SELECT ${COLUMNS}, true AS "can_remove" ${FROM} WHERE f."id" = $1`,
        [dto.id],
      );
      return { file, projectId: task.project_id };
    });
    if (!dto.in_comment) this.assign.tasksChanged(projectId, userId);
    return file;
  }

  /** For the FE server route, which answers the bytes: where they are. */
  async source(
    id: string,
    userId: string,
  ): Promise<Pick<FileRow, 'id' | 'name' | 'mime' | 'bytes' | 'url'>> {
    const { row } = await this.load(this.dataSource.manager, id, userId);
    const { name, mime, bytes, url } = row;
    return { id, name, mime, bytes, url };
  }

  /** To my trash. One waiting for a comment that wasn't sent is just gone. */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    const projectId = await this.dataSource.transaction(async (m) => {
      const { row, task } = await this.load(m, id, userId);
      if (row.user_id !== userId && !task.isProjectOwner)
        throw new ForbiddenException(F.messages.removeForbidden);
      if (row.in_comment && !row.comment_id)
        await m.query(`DELETE FROM "task_files" WHERE "id" = $1`, [id]);
      else
        await m.query(
          `UPDATE "task_files" SET "deleted_at" = now(), "deleted_by" = $2 WHERE "id" = $1`,
          [id, userId],
        );
      return task.project_id;
    });
    this.assign.tasksChanged(projectId, userId);
    return { id };
  }

  /** Settings > Storage: everything of mine, biggest first. */
  async mine(
    userId: string,
  ): Promise<{ files: StoredFile[]; storage: Storage }> {
    const m = this.dataSource.manager;
    const files: StoredFile[] = await m.query(
      `SELECT f."id", f."name", f."mime", f."bytes", f."created_at",
              t."task_id", t."title" AS "task_title", t."project_id",
              f."deleted_at" IS NOT NULL AS "trashed"
         FROM "task_files" f
         LEFT JOIN LATERAL (SELECT x."task_id", x."title", x."project_id"
           FROM "task_instance_entity" x
          WHERE (x."task_id" = f."task_id" OR x."templateId" = f."template_id")
            AND x."deletedAt" IS NULL
          ORDER BY x."task_id" = f."added_on" DESC, x."occurrenceDate" DESC NULLS LAST
          LIMIT 1) t ON true
        WHERE f."user_id" = $1
        ORDER BY f."bytes" DESC, f."created_at", f."id" LIMIT ${F.storedMax}`,
      [userId],
    );
    return { files, storage: await this.storage(m, userId) };
  }

  // -------------------------------------------------------------- helpers

  private read(
    m: EntityManager,
    taskId: string,
    userId: string,
  ): Promise<TaskFile[]> {
    return m.query(
      `SELECT ${COLUMNS}, (f."user_id" = $2 OR p."user_id" IS NOT DISTINCT FROM $2) AS "can_remove"
         FROM "task_instance_entity" t
         JOIN "task_files" f ON ${fileOn('t')} AND ${fileSeen('t', '$2')}
         JOIN "users" u ON u."user_id" = f."user_id"
         LEFT JOIN "project_entity" p ON p."project_id" = t."project_id"
        WHERE t."task_id" = $1 ORDER BY ${fileOrder('t')}`,
      [taskId, userId],
    );
  }

  private async storage(m: EntityManager, userId: string): Promise<Storage> {
    const [row]: { used: string }[] = await m.query(
      `SELECT COALESCE(sum("bytes"), 0) AS "used" FROM "task_files" WHERE "user_id" = $1`,
      [userId],
    );
    return { used: Number(row.used), limit: F.storageBytes };
  }

  private async assertRoom(
    m: EntityManager,
    dto: AddFileDto,
    userId: string,
  ): Promise<void> {
    const { used, limit } = await this.storage(m, userId);
    if (used + dto.bytes > limit)
      throw new BadRequestException(F.messages.storageFull);
    const [{ n }]: { n: number }[] = await m.query(
      `SELECT count(*)::int AS "n" FROM "task_instance_entity" t
         JOIN "task_files" f ON ${fileOn('t')}
        WHERE t."task_id" = $1
          AND (${fileSeen('t', '$2')} OR (f."in_comment" AND f."comment_id" IS NULL AND f."user_id" = $2))`,
      [dto.task_id, userId],
    );
    if (n >= F.perTask) throw new BadRequestException(F.messages.taskFull);
  }

  /** A file I may see, locked, and a task of it I may use. Else 404. */
  private async load(m: EntityManager, id: string, userId: string) {
    const [row]: FileRow[] = await m.query(
      `SELECT f."id", f."user_id", f."name", f."mime", f."bytes", f."url",
              f."in_comment", f."comment_id",
              COALESCE(f."task_id", (SELECT t."task_id" FROM "task_instance_entity" t
                WHERE t."templateId" = f."template_id" AND t."deletedAt" IS NULL
                ORDER BY t."task_id" = f."added_on" DESC LIMIT 1)) AS "on_task"
         FROM "task_files" f
        WHERE f."id" = $1 AND f."deleted_at" IS NULL
          AND (NOT f."in_comment" OR (f."comment_id" IS NULL AND f."user_id" = $2)
               OR EXISTS (SELECT 1 FROM "task_comments" c WHERE c."id" = f."comment_id"
                    AND c."deleted_at" IS NULL AND ${commentSeen('$2')}))`,
      [id, userId],
    );
    if (!row?.on_task) throw new NotFoundException(F.messages.notFound);
    try {
      const task = await this.access.assertCanUseTask(row.on_task, userId, {
        manager: m,
      });
      return { row, task };
    } catch {
      throw new NotFoundException(F.messages.notFound);
    }
  }
}

const COLUMNS = `f."id", f."name", f."mime", f."bytes", f."width", f."height",
  f."user_id", u."username", f."created_at", f."comment_id"`;
const FROM = `FROM "task_files" f JOIN "users" u ON u."user_id" = f."user_id"`;
