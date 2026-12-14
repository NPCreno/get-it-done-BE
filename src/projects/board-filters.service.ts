import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { TaskAccessService } from 'src/task/task-access.service';
import { PutBoardFiltersDto } from './dto/board-filters-dto';

type Board = typeof API_CONTRACT.boards;

/** API_CONTRACT.boards.fields.filterSet */
export interface BoardFilterSet {
  status: Board['filterStatuses'][number][];
  priority: (typeof API_CONTRACT.taskPriorities)[number][];
  due: Board['dueFilters'][number][];
  assignee: Board['assigneeFilters'][number];
  q: string;
}

/** API_CONTRACT.boards.fields.saved */
export interface SavedBoardFilters {
  filters: BoardFilterSet;
  sort: Board['sorts'][number];
}

export const DEFAULT_BOARD_FILTERS: SavedBoardFilters = {
  filters: { status: [], priority: [], due: [], assignee: 'anyone', q: '' },
  sort: 'manual',
};

const pick = <T extends string>(v: unknown, allowed: readonly T[]): T[] =>
  Array.isArray(v) ? allowed.filter((a) => (v as unknown[]).includes(a)) : [];

/** The first `max` characters, cut by code point (never half a pair). */
export function clip(text: string, max: number): string {
  return Array.from(text).slice(0, max).join('');
}

/**
 * Reads a stored row defensively (jsonb): unknown keys and values drop out
 * and missing ones take the default, so an older row never breaks the page.
 * Pure; the order of each list follows the contract.
 */

export function normalizeSaved(
  filters: unknown,
  sort: unknown,
): SavedBoardFilters {
  const f = (filters && typeof filters === 'object' ? filters : {}) as Record<
    string,
    unknown
  >;
  const b = API_CONTRACT.boards;
  return {
    filters: {
      status: pick(f.status, b.filterStatuses),
      priority: pick(f.priority, API_CONTRACT.taskPriorities),
      due: pick(f.due, b.dueFilters),
      assignee: f.assignee === 'me' ? 'me' : 'anyone',
      q: typeof f.q === 'string' ? clip(f.q, b.queryMax) : '',
    },
    sort: (b.sorts as readonly string[]).includes(sort as string)
      ? (sort as SavedBoardFilters['sort'])
      : 'manual',
  };
}

/**
 * FEAT-15a: one user's saved filters for one board. The owner or a member of
 * a live project; anyone else gets the missing-project 404.
 */
@Injectable()
export class BoardFiltersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
  ) {}

  async get(projectId: string, userId: string): Promise<SavedBoardFilters> {
    await this.access.assertCanUseProject(projectId, userId);
    const rows: { filters: unknown; sort: string }[] =
      await this.dataSource.query(
        `SELECT "filters", "sort" FROM "board_filters"
          WHERE "user_id" = $1 AND "project_id" = $2`,
        [userId, projectId],
      );
    return rows.length
      ? normalizeSaved(rows[0].filters, rows[0].sort)
      : normalizeSaved(
          DEFAULT_BOARD_FILTERS.filters,
          DEFAULT_BOARD_FILTERS.sort,
        );
  }

  async put(
    projectId: string,
    userId: string,
    dto: PutBoardFiltersDto,
  ): Promise<SavedBoardFilters> {
    await this.access.assertCanUseProject(projectId, userId);
    // Mapped explicitly (never spread a body); normalized to contract order.
    const saved = normalizeSaved(
      {
        status: dto.filters.status,
        priority: dto.filters.priority,
        due: dto.filters.due,
        assignee: dto.filters.assignee,
        q: dto.filters.q.trim(),
      },
      dto.sort,
    );
    await this.dataSource.query(
      `INSERT INTO "board_filters" ("user_id", "project_id", "filters", "sort")
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT ("user_id", "project_id")
       DO UPDATE SET "filters" = EXCLUDED."filters", "sort" = EXCLUDED."sort",
                     "updatedAt" = now()`,
      [userId, projectId, JSON.stringify(saved.filters), saved.sort],
    );
    return saved;
  }
}
