import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { NotificationsEntity } from 'src/notifications/models/notifications.entity';
import {
  CommentTarget,
  commentTarget,
  loadComment,
  mentionsIn,
} from './task-comment-target';
import { AddCommentDto, ListCommentsQueryDto } from './dto/comment-dto';
import { CommentMention } from './models/task-comment.entity';
import { TaskAccessService } from './task-access.service';
import { TaskAssignService } from './task-assign.service';
import {
  TASK_COMMENTS_CHANGED,
  TaskCommentsChangedEvent,
} from './task-comment-events';
import { notifyComment } from './task-comment-notify';
import {
  commentOn,
  commentSeen,
  commentUnread,
  readJoin,
} from './task-comment-sql';
import { commentFilesSql, fileOn } from './task-file-sql';
import {
  CommentPerson,
  readActivity,
  TimelineActivity,
} from './task-comment-timeline';

const C = API_CONTRACT.comments;
type Filter = (typeof C.filters)[number];

/** API_CONTRACT.files.fields.commentFile */
export interface CommentFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
}

/** API_CONTRACT.comments.fields.comment */
export interface TimelineComment {
  id: string;
  user_id: string;
  username: string;
  body: string;
  mentions: CommentMention[];
  created_at: Date;
  edited_at: Date | null;
  previous_body: string | null;
  /** On one day of a repeating task only. */
  day_only: boolean;
  /** Written before the project was shared: only its author sees it. */
  private: boolean;
  unread: boolean;
  files: CommentFile[];
}

export interface Timeline {
  task: {
    task_id: string;
    title: string;
    project_id: string | null;
    project_title: string | null;
    template_id: string | null;
    occurrence_date: string | null;
    people: CommentPerson[];
  };
  filter: Filter;
  total: number;
  /** Comments before the first one sent. */
  earlier: number;
  comments: TimelineComment[];
  activity: TimelineActivity[];
}

/**
 * FEAT-29: comments on a task, and its timeline. Whoever may see the task may
 * comment. On a repeating task a comment is for the whole series unless it is
 * asked to be for that day only.
 */
@Injectable()
export class TaskCommentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly assign: TaskAssignService,
    private readonly events: EventEmitter2,
  ) {}

  /** The newest comments (or the ones before `before`), oldest first. */
  async timeline(
    taskId: string,
    userId: string,
    q: ListCommentsQueryDto = {},
  ): Promise<Timeline> {
    const m = this.dataSource.manager;
    const t = await commentTarget(this.access, m, taskId, userId);
    const where = `${commentOn('t')} AND ${commentSeen('$2')} AND c."deleted_at" IS NULL`;
    const from = `FROM "task_instance_entity" t JOIN "task_comments" c ON ${where}`;
    const [counts]: { total: number; unread: number; since: number }[] =
      await m.query(
        `SELECT count(*)::int AS "total",
                count(*) FILTER (WHERE ${commentUnread('t', '$2')})::int AS "unread",
                count(*) FILTER (WHERE c."created_at" >= (
                  SELECT a."created_at" FROM "task_comments" a WHERE a."id" = $3))::int AS "since"
           ${from} ${readJoin('$2')} WHERE t."task_id" = $1`,
        [taskId, userId, q.around ?? null],
      );
    // The first page reaches back to the first new one, or the one linked to.
    const limit = q.before
      ? (q.limit ?? C.pageSize)
      : Math.min(
          Math.max(q.limit ?? C.firstPage, counts.unread + 1, counts.since + 1),
          C.pageMax,
        );
    const rows: (TimelineComment & { older: number })[] = await m.query(
      `SELECT c."id", c."user_id", u."username", c."body", c."mentions",
              c."created_at", c."edited_at", c."previous_body",
              (c."task_id" IS NOT NULL AND t."templateId" IS NOT NULL) AS "day_only",
              NOT c."shared" AS "private",
              ${commentUnread('t', '$2')} AS "unread", ${commentFilesSql} AS "files"
         ${from} JOIN "users" u ON u."user_id" = c."user_id" ${readJoin('$2')}
        WHERE t."task_id" = $1 AND ($3::uuid IS NULL OR (c."created_at", c."id") < (
          SELECT b."created_at", b."id" FROM "task_comments" b WHERE b."id" = $3))
        ORDER BY c."created_at" DESC, c."id" DESC LIMIT $4`,
      [taskId, userId, q.before ?? null, limit + 1],
    );
    const more = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    const [older]: { n: number }[] = more
      ? await m.query(
          `SELECT count(*)::int AS "n" ${from} WHERE t."task_id" = $1
             AND (c."created_at", c."id") < (SELECT b."created_at", b."id"
                   FROM "task_comments" b WHERE b."id" = $3)`,
          [taskId, userId, page[0].id],
        )
      : [{ n: 0 }];
    const [me]: { commentFilter: Filter | null }[] = await m.query(
      `SELECT "commentFilter" FROM "users" WHERE "user_id" = $1`,
      [userId],
    );
    return {
      task: {
        task_id: t.task_id,
        title: t.title,
        project_id: t.project_id,
        project_title: t.project_title,
        template_id: t.template_id,
        occurrence_date: t.occurrence_date,
        people: t.people,
      },
      filter: me?.commentFilter ?? 'all',
      total: counts.total,
      earlier: older.n,
      comments: page,
      activity: q.before ? [] : await readActivity(m, taskId, userId),
    };
  }

  /** `id` is the sender's own, so sending again after a lost answer adds nothing. */
  async add(
    taskId: string,
    userId: string,
    dto: AddCommentDto,
  ): Promise<TimelineComment> {
    const id = dto.id ?? randomUUID();
    const { t, shared, sent } = await this.dataSource.transaction(async (m) => {
      const t = await commentTarget(this.access, m, taskId, userId);
      const day = t.template === null || dto.scope === 'day';
      const shared = t.people.length > 1;
      const mentions = mentionsIn(dto.body, dto.mentions, t, userId);
      const added: unknown[] = await m.query(
        `INSERT INTO "task_comments"
           ("id", "task_id", "template_id", "user_id", "body", "mentions", "shared", "created_at")
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, clock_timestamp())
         ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
        [
          id,
          day ? taskId : null,
          day ? null : t.template,
          userId,
          dto.body,
          JSON.stringify(mentions),
          shared,
        ],
      );
      if (added.length === 0) return { t, shared: false, sent: [] };
      const files = dto.files ?? [];
      if (files.length) await this.attach(m, id, taskId, userId, files);
      const sent = shared
        ? await notifyComment(m, {
            ...t,
            commentId: id,
            body:
              dto.body ||
              `Added ${files.length === 1 ? 'a file' : `${files.length} files`}`,
            actorId: userId,
            mentioned: mentions.map((x) => x.user_id),
            toOthers: true,
          })
        : [];
      return { t, shared, sent };
    });
    this.tell(t, userId, shared, sent);
    return this.one(id, taskId, userId);
  }

  /** My own only. People newly mentioned are told. */
  async edit(
    id: string,
    userId: string,
    dto: { body: string; mentions?: string[] },
  ): Promise<TimelineComment> {
    const { t, row, sent } = await this.dataSource.transaction(async (m) => {
      const { row, t } = await loadComment(this.access, m, id, userId);
      if (row.deleted_at) throw new NotFoundException(C.messages.notFound);
      if (row.user_id !== userId)
        throw new ForbiddenException(C.messages.editForbidden);
      if (row.body === dto.body) return { t, row, sent: [] };
      const mentions = mentionsIn(dto.body, dto.mentions, t, userId);
      await m.query(
        `UPDATE "task_comments" SET "previous_body" = "body", "body" = $2,
                "mentions" = $3::jsonb, "edited_at" = now() WHERE "id" = $1`,
        [id, dto.body, JSON.stringify(mentions)],
      );
      const before = new Set(row.mentions.map((x) => x.user_id));
      const sent = row.shared
        ? await notifyComment(m, {
            ...t,
            commentId: id,
            body: dto.body,
            actorId: userId,
            mentioned: mentions
              .map((x) => x.user_id)
              .filter((u) => !before.has(u)),
            toOthers: false,
          })
        : [];
      return { t, row, sent };
    });
    this.tell(t, userId, row.shared, sent);
    return this.one(id, t.task_id, userId);
  }

  /** My own, or anyone's on a project of mine. Its notifications go with it. */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    const { t, row } = await this.dataSource.transaction(async (m) => {
      const { row, t } = await loadComment(this.access, m, id, userId);
      if (row.deleted_at) throw new NotFoundException(C.messages.notFound);
      if (row.user_id !== userId && t.owner_id !== userId)
        throw new ForbiddenException(C.messages.deleteForbidden);
      await m.query(
        `UPDATE "task_comments" SET "deleted_at" = now(), "deleted_by" = $2 WHERE "id" = $1`,
        [id, userId],
      );
      await m.query(
        `UPDATE "notifications" SET "deletedAt" = now() AT TIME ZONE 'UTC'
          WHERE "dedupeKey" = $1 AND "deletedAt" IS NULL`,
        [`comment:${id}`],
      );
      return { row, t };
    });
    this.tell(t, userId, row.shared, []);
    return { id };
  }

  /** Undo of my own delete, for a short while. */
  async restore(id: string, userId: string): Promise<TimelineComment> {
    const { t, row } = await this.dataSource.transaction(async (m) => {
      const { row, t } = await loadComment(this.access, m, id, userId);
      const updated: [{ id: string }[], number] = await m.query(
        `UPDATE "task_comments" SET "deleted_at" = NULL, "deleted_by" = NULL
          WHERE "id" = $1 AND "deleted_by" = $2
            AND "deleted_at" > now() - make_interval(mins => $3) RETURNING "id"`,
        [id, userId, C.undoMinutes],
      );
      if (updated[0].length === 0)
        throw new ConflictException(C.messages.undoGone);
      await m.query(
        `UPDATE "notifications" SET "deletedAt" = NULL WHERE "dedupeKey" = $1`,
        [`comment:${id}`],
      );
      return { row, t };
    });
    this.tell(t, userId, row.shared, []);
    return this.one(id, t.task_id, userId);
  }

  /** I have read this task's comments up to this one. Never moves back. */
  async markRead(
    taskId: string,
    userId: string,
    commentId: string,
  ): Promise<{ task_id: string }> {
    const m = this.dataSource.manager;
    await this.access.assertCanUseTask(taskId, userId);
    const found: unknown[] = await m.query(
      `SELECT 1 FROM "task_instance_entity" t
         JOIN "task_comments" c ON ${commentOn('t')} AND ${commentSeen('$2')}
        WHERE t."task_id" = $1 AND c."id" = $3`,
      [taskId, userId, commentId],
    );
    if (found.length === 0) throw new NotFoundException(C.messages.notFound);
    for (const column of ['task_id', 'template_id'] as const)
      await m.query(
        `INSERT INTO "task_comment_reads" ("user_id", "${column}", "last_read_at")
         SELECT $2, t."${column === 'task_id' ? 'task_id' : 'templateId'}", c."created_at"
           FROM "task_instance_entity" t, "task_comments" c
          WHERE t."task_id" = $1 AND c."id" = $3
            ${column === 'template_id' ? 'AND t."templateId" IS NOT NULL' : ''}
         ON CONFLICT ("user_id", "${column}") DO UPDATE SET "last_read_at" =
           GREATEST("task_comment_reads"."last_read_at", EXCLUDED."last_read_at")`,
        [taskId, userId, commentId],
      );
    await m.query(
      `UPDATE "notifications" n SET "read" = true
         FROM "task_instance_entity" t
         JOIN "task_comments" c ON ${commentOn('t')}
        WHERE t."task_id" = $1 AND n."user_id" = $2 AND n."read" = false
          AND n."dedupeKey" = 'comment:' || c."id"
          AND c."created_at" <= (SELECT r."created_at" FROM "task_comments" r WHERE r."id" = $3)`,
      [taskId, userId, commentId],
    );
    return { task_id: taskId };
  }

  async setFilter(userId: string, filter: Filter): Promise<{ filter: Filter }> {
    await this.dataSource.query(
      `UPDATE "users" SET "commentFilter" = $2 WHERE "user_id" = $1`,
      [userId, filter],
    );
    return { filter };
  }

  // -------------------------------------------------------------- helpers

  /** FEAT-31: the files that waited for this comment are its own now. */
  private async attach(
    m: EntityManager,
    commentId: string,
    taskId: string,
    userId: string,
    files: string[],
  ): Promise<void> {
    const [rows]: [unknown[], number] = await m.query(
      `UPDATE "task_files" f SET "comment_id" = $1
         FROM "task_instance_entity" t
        WHERE t."task_id" = $2 AND ${fileOn('t')} AND f."id" = ANY($4::uuid[])
          AND f."user_id" = $3 AND f."in_comment" AND f."comment_id" IS NULL
          AND f."deleted_at" IS NULL RETURNING f."id"`,
      [commentId, taskId, userId, files],
    );
    if (rows.length !== files.length)
      throw new BadRequestException(API_CONTRACT.files.messages.notFound);
  }

  private async one(
    id: string,
    taskId: string,
    userId: string,
  ): Promise<TimelineComment> {
    const rows: TimelineComment[] = await this.dataSource.query(
      `SELECT c."id", c."user_id", u."username", c."body", c."mentions",
              c."created_at", c."edited_at", c."previous_body",
              (c."task_id" IS NOT NULL AND t."templateId" IS NOT NULL) AS "day_only",
              NOT c."shared" AS "private", false AS "unread",
              ${commentFilesSql} AS "files"
         FROM "task_instance_entity" t
         JOIN "task_comments" c ON ${commentOn('t')} AND c."user_id" = $3
         JOIN "users" u ON u."user_id" = c."user_id"
        WHERE t."task_id" = $2 AND c."id" = $1 AND c."deleted_at" IS NULL`,
      [id, taskId, userId],
    );
    // An id someone else's comment already has.
    if (!rows[0]) throw new BadRequestException(C.messages.idTaken);
    return rows[0];
  }

  /** After the commit: the live event and the new notifications. */
  private tell(
    t: CommentTarget,
    actorId: string,
    shared: boolean,
    sent: NotificationsEntity[],
  ): void {
    for (const n of sent) this.assign.notificationCreated(n);
    if (!shared || !t.project_id) return;
    this.events.emit(TASK_COMMENTS_CHANGED, {
      projectId: t.project_id,
      actorId,
      taskId: t.task_id,
      templateId: t.template_id,
    } satisfies TaskCommentsChangedEvent);
  }
}
