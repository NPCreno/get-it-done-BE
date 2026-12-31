import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { SaveTagFilterDto, UpdateTagDto } from './dto/tag-dto';
import { nextTagColor, TagColor, tagKey, tagListProject } from './tag-rules';
import { TaskAccessService } from './task-access.service';
import { accessibleTo } from './task-scope';
import { TaskSeriesService } from './task-series.service';

const T = API_CONTRACT.tags;

/** API_CONTRACT.tags.fields.tag */
export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  /** Open tasks I can see with it; a repeating task counts once. */
  count: number;
}
/** API_CONTRACT.tags.fields.filter */
export interface TagFilter {
  list: string;
  tags: string[];
  match: (typeof T.matches)[number];
}
/** API_CONTRACT.tags.fields.taskTags */
export interface TaskTags {
  task_id: string;
  template_id: string | null;
  tags: string[];
}

/** An open task of a live project (or none) the user ($1) may see. */
const OPEN = `t."deletedAt" IS NULL AND t."status" <> 'Complete'
  AND ${accessibleTo('t').replace(/:uid\b/g, '$1')}
  AND (t."project_id" IS NULL OR EXISTS (SELECT 1 FROM "project_entity" lp
        WHERE lp."project_id" = t."project_id" AND lp."deletedAt" IS NULL))`;

/**
 * FEAT-26: private tags. A tag, what it is on and the filters made of tags
 * belong to one user; nothing is sent to other members of a shared project. A
 * repeating task is tagged as a series, as it is starred.
 */
@Injectable()
export class TaskTagService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
  ) {}

  /** All my tags (A to Z) and the filter of each list that has one. */
  async all(userId: string): Promise<{ tags: Tag[]; filters: TagFilter[] }> {
    const [tags, filters] = await Promise.all([
      this.tags(userId),
      this.filters(userId),
    ]);
    return { tags, filters };
  }

  /** Replaces my tags on a task (or its series); new names become tags. */
  async setTags(
    taskId: string,
    names: string[],
    userId: string,
  ): Promise<TaskTags> {
    await this.access.assertCanUseTask(taskId, userId);
    return this.dataSource.transaction(async (m) => {
      const [task]: {
        templateId: number | null;
        template_id: string | null;
      }[] = await m.query(
        `SELECT t."templateId", tpl."taskTemplate_id" AS "template_id"
             FROM "task_instance_entity" t
             LEFT JOIN "task_template_entity" tpl ON tpl."id" = t."templateId"
            WHERE t."task_id" = $1`,
        [taskId],
      );
      const tags = await this.tagInside(m, userId, names, {
        taskId,
        templateId: task.templateId,
      });
      return { task_id: taskId, template_id: task.template_id, tags };
    });
  }

  /** `setTags` inside the caller's transaction, for a task just created. */
  async tagInside(
    m: EntityManager,
    userId: string,
    names: string[],
    target: { taskId: string | null; templateId: number | null },
  ): Promise<string[]> {
    const ids = await this.findOrCreate(m, userId, names);
    const series = target.templateId !== null;
    const column = series ? 'template_id' : 'task_id';
    const value = series ? target.templateId : target.taskId;
    await m.query(
      `DELETE FROM "task_tags" WHERE "user_id" = $1 AND "${column}" = $2`,
      [userId, value],
    );
    if (ids.length)
      await m.query(
        `INSERT INTO "task_tags" ("user_id", "${column}", "tag_id", "pos")
         SELECT $1, $2, u.id, u.pos
           FROM unnest($3::uuid[]) WITH ORDINALITY AS u(id, pos)`,
        [userId, value, ids],
      );
    return ids;
  }

  /** Renames or recolors; a name I already use is 409 (merge does that). */
  async update(id: string, dto: UpdateTagDto, userId: string): Promise<Tag> {
    await this.dataSource.transaction(async (m) => {
      await this.lock(m, userId);
      await this.assertMine(m, id, userId);
      if (dto.name !== undefined) {
        const [taken]: { id: string }[] = await m.query(
          `SELECT "id" FROM "tags"
            WHERE "user_id" = $1 AND "name_key" = $2 AND "id" <> $3`,
          [userId, tagKey(dto.name), id],
        );
        if (taken) throw new ConflictException(T.messages.nameTaken);
        await m.query(
          `UPDATE "tags" SET "name" = $2, "name_key" = $3 WHERE "id" = $1`,
          [id, dto.name, tagKey(dto.name)],
        );
      }
      if (dto.color !== undefined)
        await m.query(`UPDATE "tags" SET "color" = $2 WHERE "id" = $1`, [
          id,
          dto.color,
        ]);
    });
    return (await this.tags(userId, id))[0];
  }

  /** Everything tagged `id` gets `into`; then `id` is deleted. */
  async merge(id: string, into: string, userId: string): Promise<Tag> {
    if (id === into) throw new BadRequestException(T.messages.mergeSelf);
    await this.dataSource.transaction(async (m) => {
      await this.lock(m, userId);
      await this.assertMine(m, id, userId);
      await this.assertMine(m, into, userId);
      await m.query(
        `UPDATE "task_tags" a SET "tag_id" = $2
          WHERE a."tag_id" = $1 AND NOT EXISTS (
            SELECT 1 FROM "task_tags" b WHERE b."tag_id" = $2
               AND (b."task_id" = a."task_id" OR b."template_id" = a."template_id"))`,
        [id, into],
      );
      await m.query(
        `UPDATE "tag_filters" SET "tags" = CASE
             WHEN $3::uuid = ANY("tags") THEN array_remove("tags", $2::uuid)
             ELSE array_replace("tags", $2::uuid, $3::uuid) END
          WHERE "user_id" = $1 AND $2::uuid = ANY("tags")`,
        [userId, id, into],
      );
      await m.query(`DELETE FROM "tags" WHERE "id" = $1`, [id]);
    });
    return (await this.tags(userId, into))[0];
  }

  /** Deletes the tag; its tasks stay. */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    await this.dataSource.transaction(async (m) => {
      await this.assertMine(m, id, userId);
      await m.query(`DELETE FROM "tags" WHERE "id" = $1`, [id]);
    });
    return { id };
  }

  /** Saves (or, without tags, clears) one list's filter. */
  async saveFilter(userId: string, dto: SaveTagFilterDto): Promise<TagFilter> {
    const project = tagListProject(dto.list);
    if (project === undefined)
      throw new BadRequestException(T.messages.unknownList);
    if (project !== null)
      await this.access.assertCanUseProject(project, userId);
    const tags = [...new Set(dto.tags)];
    if (tags.length === 0)
      await this.dataSource.query(
        `DELETE FROM "tag_filters" WHERE "user_id" = $1 AND "list_key" = $2`,
        [userId, dto.list],
      );
    else
      await this.dataSource.query(
        `INSERT INTO "tag_filters" ("user_id", "list_key", "project_id", "tags", "match")
         VALUES ($1, $2, $3, $4::uuid[], $5)
         ON CONFLICT ("user_id", "list_key")
         DO UPDATE SET "tags" = EXCLUDED."tags", "match" = EXCLUDED."match"`,
        [userId, dto.list, project, tags, dto.match],
      );
    const [saved] = await this.filters(userId, dto.list);
    return saved ?? { list: dto.list, tags: [], match: dto.match };
  }

  async assertMine(
    m: EntityManager,
    id: string,
    userId: string,
  ): Promise<void> {
    const [row]: { id: string }[] = await m.query(
      `SELECT "id" FROM "tags" WHERE "id" = $1 AND "user_id" = $2`,
      [id, userId],
    );
    if (!row) throw new NotFoundException(T.messages.notFound);
  }

  /** The ids of these names, in order and once each. */
  private async findOrCreate(
    m: EntityManager,
    userId: string,
    names: string[],
  ): Promise<string[]> {
    if (names.length === 0) return [];
    await this.lock(m, userId);
    const mine: { id: string; name_key: string; color: string }[] =
      await m.query(
        `SELECT "id", "name_key", "color" FROM "tags" WHERE "user_id" = $1`,
        [userId],
      );
    const byKey = new Map(mine.map((t) => [t.name_key, t.id]));
    const colors = mine.map((t) => t.color);
    const ids = new Set<string>();
    for (const name of names) {
      const key = tagKey(name);
      let id = byKey.get(key);
      if (!id) {
        if (byKey.size >= T.perUserMax)
          throw new BadRequestException(T.messages.limit);
        const color = nextTagColor(colors);
        const [made]: { id: string }[] = await m.query(
          `INSERT INTO "tags" ("user_id", "name", "name_key", "color")
           VALUES ($1, $2, $3, $4) RETURNING "id"`,
          [userId, name, key, color],
        );
        id = made.id;
        byKey.set(key, id);
        colors.push(color);
      }
      ids.add(id);
    }
    return [...ids];
  }

  /** One change of a user's tags at a time. */
  private async lock(m: EntityManager, userId: string): Promise<void> {
    await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tags:${userId}`,
    ]);
  }

  private tags(userId: string, id?: string): Promise<Tag[]> {
    return this.dataSource.query(
      `SELECT g."id", g."name", g."color", (SELECT count(*)::int FROM (
           SELECT t."task_id" AS "what" FROM "task_tags" tt
             JOIN "task_instance_entity" t ON t."task_id" = tt."task_id"
            WHERE tt."tag_id" = g."id" AND ${OPEN}
           UNION
           SELECT CASE WHEN ${TaskSeriesService.liveCopy('t')}
                       THEN 'series ' || t."templateId" ELSE t."task_id" END
             FROM "task_tags" tt
             JOIN "task_instance_entity" t ON t."templateId" = tt."template_id"
            WHERE tt."tag_id" = g."id" AND ${OPEN}) n) AS "count"
         FROM "tags" g
        WHERE g."user_id" = $1 AND ($2::uuid IS NULL OR g."id" = $2)
        ORDER BY g."name_key"`,
      [userId, id ?? null],
    );
  }

  /** Lists whose tags were all deleted since have no filter. */
  private filters(userId: string, list?: string): Promise<TagFilter[]> {
    return this.dataSource.query(
      `SELECT f."list_key" AS "list",
              json_agg(g."id" ORDER BY array_position(f."tags", g."id")) AS "tags",
              f."match"
         FROM "tag_filters" f
         JOIN "tags" g ON g."id" = ANY(f."tags") AND g."user_id" = f."user_id"
        WHERE f."user_id" = $1 AND ($2::varchar IS NULL OR f."list_key" = $2)
        GROUP BY f."user_id", f."list_key"
        ORDER BY f."list_key"`,
      [userId, list ?? null],
    );
  }
}
