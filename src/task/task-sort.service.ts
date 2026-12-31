import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { SaveSortDto } from './dto/save-sort-dto';
import { TaskInstanceEntity } from './models/taskInstance.entity';
import { planRanks } from './rank-plan';
import { TaskAccessService } from './task-access.service';
import { accessibleTo } from './task-scope';

const S = API_CONTRACT.sorts;

/** API_CONTRACT.sorts.fields.saved */
export interface SavedSort {
  list: string;
  field: (typeof S.sortFields)[number];
  dir: (typeof S.dirs)[number];
  order: string[];
}

/** A finished task keeps its place this long, so unticking it puts it back. */
const DONE_KEPT = `interval '30 days'`;

/**
 * The project of a `project:<id>:up-next` list; null for the other two lists;
 * undefined for anything else. Pure.
 */
export function listProject(list: string): string | null | undefined {
  if ((S.lists as readonly string[]).includes(list)) return null;
  return /^project:([^:\s]{1,100}):up-next$/.exec(list)?.[1];
}

/**
 * FEAT-23a: how a user sorts their task lists, and their own ("Manual") order
 * of each. Private to the user: nothing is sent to other members, and a
 * project's board order (`position`) is a different thing.
 */
@Injectable()
export class TaskSortService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
  ) {}

  /** Every list I have sorted, with its manual order (empty: never set). */
  async all(userId: string): Promise<SavedSort[]> {
    return this.read(this.dataSource.manager, userId);
  }

  /**
   * Saves the sort of one list and, when `order` is sent, replaces its manual
   * order. Tasks I can't see (or that aren't on the list) are left out.
   */
  async save(userId: string, dto: SaveSortDto): Promise<SavedSort> {
    const project = listProject(dto.list);
    if (project === undefined)
      throw new BadRequestException(S.messages.unknownList);
    if (project !== null)
      await this.access.assertCanUseProject(project, userId);
    return this.dataSource.transaction(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `sort:${userId}:${dto.list}`,
      ]);
      await m.query(
        `INSERT INTO "sort_prefs" ("user_id", "list_key", "project_id", "field", "dir")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("user_id", "list_key")
         DO UPDATE SET "field" = EXCLUDED."field", "dir" = EXCLUDED."dir",
                       "updatedAt" = now()`,
        [userId, dto.list, project, dto.field, dto.dir],
      );
      if (dto.order) await this.saveOrder(m, userId, dto.list, dto.order);
      const [saved] = await this.read(m, userId, dto.list);
      return saved;
    });
  }

  private async saveOrder(
    m: EntityManager,
    userId: string,
    list: string,
    order: string[],
  ): Promise<void> {
    const project = listProject(list);
    const mine = m
      .getRepository(TaskInstanceEntity)
      .createQueryBuilder('t')
      .select('t.task_id', 'task_id')
      .where('t.task_id = ANY(:ids)', { ids: order })
      .andWhere(accessibleTo('t'), { uid: userId })
      .andWhere(
        `(t.status <> 'Complete' OR t."completedAt" > now() - ${DONE_KEPT})`,
      );
    if (project) mine.andWhere('t.project_id = :project', { project });
    const rows = await mine.getRawMany<{ task_id: string }>();
    const known = new Set(rows.map((r) => r.task_id));
    const ids = [...new Set(order)].filter((id) => known.has(id));
    await m.query(
      `DELETE FROM "manual_rank"
        WHERE "user_id" = $1 AND "list_key" = $2 AND NOT ("task_id" = ANY($3))`,
      [userId, list, ids],
    );
    const saved: { task_id: string; rank: string }[] = await m.query(
      `SELECT "task_id", "rank" FROM "manual_rank"
        WHERE "user_id" = $1 AND "list_key" = $2`,
      [userId, list],
    );
    const writes = planRanks(
      ids,
      new Map(saved.map((r) => [r.task_id, r.rank])),
    );
    if (!writes.size) return;
    await m.query(
      `INSERT INTO "manual_rank" ("user_id", "list_key", "task_id", "rank")
       SELECT $1, $2, u.id, u.rank FROM unnest($3::varchar[], $4::varchar[]) AS u(id, rank)
       ON CONFLICT ("user_id", "list_key", "task_id")
       DO UPDATE SET "rank" = EXCLUDED."rank"`,
      [userId, list, [...writes.keys()], [...writes.values()]],
    );
  }

  private read(
    m: EntityManager,
    userId: string,
    list?: string,
  ): Promise<SavedSort[]> {
    return m.query(
      `SELECT p."list_key" AS "list", p."field", p."dir",
              COALESCE((SELECT json_agg(r."task_id" ORDER BY r."rank", r."task_id")
                 FROM "manual_rank" r
                WHERE r."user_id" = p."user_id" AND r."list_key" = p."list_key"),
                '[]'::json) AS "order"
         FROM "sort_prefs" p
        WHERE p."user_id" = $1 AND ($2::varchar IS NULL OR p."list_key" = $2)
        ORDER BY p."list_key"`,
      [userId, list ?? null],
    );
  }
}
