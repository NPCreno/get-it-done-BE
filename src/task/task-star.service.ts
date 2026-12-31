import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  StarredTaskRow,
  TaskStarResult,
} from './interfaces/taskInstanceResponse';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { TaskAccessService } from './task-access.service';
import { TaskQueryService } from './task-query.service';
import { accessibleTo } from './task-scope';
import { TaskSeriesService } from './task-series.service';
import { TaskTagService } from './task-tag.service';

/** "Starred everywhere" order: own projects, shared ones, then no project. */
function projectRank(t: TaskInstanceEntity, userId: string): number {
  if (!t.project) return 2;
  return t.project.user_id === userId ? 0 : 1;
}

const time = (d: Date | null | undefined, missing: number) =>
  d ? new Date(d).getTime() : missing;

/**
 * FEAT-22a: private stars. A repeating task is starred as a series, so every
 * copy (also the ones not generated yet) carries the star. Nothing is sent to
 * other members: a star only changes its owner's lists.
 */
@Injectable()
export class TaskStarService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly query: TaskQueryService,
    private readonly series: TaskSeriesService,
    private readonly tags: TaskTagService,
  ) {}

  /** Idempotent; a second star keeps the first `starredAt`. */
  async setStar(
    taskId: string,
    starred: boolean,
    userId: string,
  ): Promise<TaskStarResult> {
    await this.access.assertCanUseTask(taskId, userId);
    if (starred)
      await this.dataSource.query(
        `INSERT INTO "task_stars" ("user_id", "task_id", "template_id")
         SELECT $1, CASE WHEN t."templateId" IS NULL THEN t."task_id" END, t."templateId"
           FROM "task_instance_entity" t WHERE t."task_id" = $2
         ON CONFLICT DO NOTHING`,
        [userId, taskId],
      );
    else
      await this.dataSource.query(
        `DELETE FROM "task_stars" s USING "task_instance_entity" t
          WHERE t."task_id" = $2 AND s."user_id" = $1
            AND (s."task_id" = t."task_id" OR s."template_id" = t."templateId")`,
        [userId, taskId],
      );
    const row = await this.query.taskRow(taskId, userId);
    return {
      task_id: row.task_id,
      template_id: row.template_id,
      starred: row.starred,
      starredAt: row.starredAt,
    };
  }

  /**
   * Every unfinished task I starred and may still see, whoever it is assigned
   * to and with or without a date. A live repeating series is one row (the
   * same pick as the project page) and is left out once today's copy is done.
   */
  async listStarred(userId: string, tz?: string): Promise<StarredTaskRow[]> {
    return this.listMarked(userId, tz, null);
  }

  /**
   * FEAT-26: every unfinished task with this tag of mine, in the same shape and
   * order. A series stays listed after today's copy is done, while it goes on.
   */
  async listTagged(
    tagId: string,
    userId: string,
    tz?: string,
  ): Promise<StarredTaskRow[]> {
    await this.tags.assertMine(this.dataSource.manager, tagId, userId);
    return this.listMarked(userId, tz, tagId);
  }

  /** My starred tasks, or (`tagId`) the ones with that tag. */
  private async listMarked(
    userId: string,
    tz: string | undefined,
    tagId: string | null,
  ): Promise<StarredTaskRow[]> {
    const marks = tagId
      ? `(SELECT * FROM "task_tags" WHERE "tag_id" = '${tagId}')`
      : `"task_stars"`;
    const live: { id: number }[] = await this.dataSource.query(
      `SELECT tpl."id" FROM ${marks} s
         JOIN "task_template_entity" tpl
           ON tpl."id" = s."template_id" AND tpl."deletedAt" IS NULL
        WHERE s."user_id" = $1`,
      [userId],
    );
    const picks = live.length
      ? await this.series.picks(
          live.map((r) => Number(r.id)),
          userId,
          tz,
        )
      : [];
    const open = picks.filter(
      ({ pick }) => !pick.done_today || (tagId && pick.next_date !== null),
    );
    const repeatOf = new Map(open.map((p) => [p.pick.task_id, p.repeat]));
    const tasks = await this.dataSource
      .getRepository(TaskInstanceEntity)
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.project', 'p')
      .leftJoinAndSelect('t.template', 'tpl')
      .where(accessibleTo('t'), { uid: userId })
      // A deleted project's tasks are gone from every list (the join is null).
      .andWhere('("t"."project_id" IS NULL OR "p"."project_id" IS NOT NULL)')
      .andWhere(
        `(t.task_id = ANY(:picked) OR (NOT ${TaskSeriesService.liveCopy('t')}
           AND t.status <> 'Complete'
           AND EXISTS (SELECT 1 FROM ${marks} s WHERE s."user_id" = :uid
             AND (s."task_id" = "t"."task_id" OR s."template_id" = "t"."templateId"))))`,
        { picked: [...repeatOf.keys()] },
      )
      .getMany();
    tasks.sort(
      (a, b) =>
        projectRank(a, userId) - projectRank(b, userId) ||
        time(b.project?.createdAt, 0) - time(a.project?.createdAt, 0) ||
        (a.project?.project_id ?? '').localeCompare(
          b.project?.project_id ?? '',
        ) ||
        time(a.due_date, Number.MAX_SAFE_INTEGER) -
          time(b.due_date, Number.MAX_SAFE_INTEGER) ||
        time(b.createdAt, 0) - time(a.createdAt, 0),
    );
    const rows = await this.query.toUserRows(tasks, userId);
    return rows.map((r) => ({ ...r, repeat: repeatOf.get(r.task_id) ?? null }));
  }
}
