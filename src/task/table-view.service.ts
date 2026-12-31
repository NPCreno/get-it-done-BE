import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { SaveTableViewDto } from './dto/table-view-dto';
import { TaskAccessService } from './task-access.service';

const T = API_CONTRACT.tableViews;

/** API_CONTRACT.tableViews.fields.saved */
export interface SavedTableView {
  list: string;
  filters: {
    status: (typeof T.statuses)[number];
    priority: (typeof API_CONTRACT.taskPriorities)[number][];
    due: (typeof T.dueFilters)[number][];
    projects: string[];
    tags: string[];
    match: (typeof API_CONTRACT.tags.matches)[number];
  };
  group: (typeof T.groups)[number];
  sort: {
    field: (typeof T.sortFields)[number];
    dir: (typeof API_CONTRACT.sorts.dirs)[number];
  } | null;
  columns: {
    id: (typeof T.columns)[number];
    width: number | null;
    hidden: boolean;
  }[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const oneOf = <V extends string>(v: unknown, allowed: readonly V[]) =>
  allowed.find((a) => a === v);
const some = <V extends string>(v: unknown, allowed: readonly V[]): V[] =>
  Array.isArray(v) ? allowed.filter((a) => (v as unknown[]).includes(a)) : [];
const texts = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === 'string'))].slice(
        0,
        max,
      )
    : [];

/** The project of a `project:<id>` table; null for `all`; undefined for anything else. Pure. */
export function tableProject(list: string): string | null | undefined {
  if (list === T.lists[0]) return null;
  return /^project:([^:\s]{1,100})$/.exec(list)?.[1];
}

/**
 * Reads a stored view defensively (jsonb): unknown keys and values drop out
 * and missing ones take the default, so an older row never breaks the page.
 */
export function normalizeView(list: string, stored: unknown): SavedTableView {
  const v = obj(stored);
  const f = obj(v.filters);
  const field = oneOf(obj(v.sort).field, T.sortFields);
  const seen = new Set<string>();
  const columns: SavedTableView['columns'] = [];
  for (const raw of Array.isArray(v.columns) ? v.columns : []) {
    const c = obj(raw);
    const id = oneOf(c.id, T.columns);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const w = c.width;
    columns.push({
      id,
      width:
        Number.isInteger(w) &&
        (w as number) >= T.widthMin &&
        (w as number) <= T.widthMax
          ? (w as number)
          : null,
      hidden:
        c.hidden === true && !(T.alwaysShown as readonly string[]).includes(id),
    });
  }
  return {
    list,
    filters: {
      status: oneOf(f.status, T.statuses) ?? 'open',
      priority: some(f.priority, API_CONTRACT.taskPriorities),
      due: some(f.due, T.dueFilters),
      projects: texts(f.projects, T.projectsMax),
      tags: texts(f.tags, API_CONTRACT.tags.perUserMax),
      match: oneOf(f.match, API_CONTRACT.tags.matches) ?? 'all',
    },
    group:
      oneOf(v.group, T.groups) ??
      (tableProject(list) === null ? 'project' : 'none'),
    sort: field
      ? {
          field,
          dir: oneOf(obj(v.sort).dir, API_CONTRACT.sorts.dirs) ?? 'asc',
        }
      : null,
    columns,
  };
}

/** FEAT-27: how I left each of my tables. Private to the user. */
@Injectable()
export class TableViewService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
  ) {}

  async all(userId: string): Promise<SavedTableView[]> {
    const rows: { list_key: string; view: unknown }[] =
      await this.dataSource.query(
        `SELECT "list_key", "view" FROM "table_views"
          WHERE "user_id" = $1 ORDER BY "list_key"`,
        [userId],
      );
    return rows.map((r) => normalizeView(r.list_key, r.view));
  }

  async save(userId: string, dto: SaveTableViewDto): Promise<SavedTableView> {
    const project = tableProject(dto.list);
    if (project === undefined)
      throw new BadRequestException(T.messages.unknownList);
    if (project !== null)
      await this.access.assertCanUseProject(project, userId);
    // Never the body itself: only what the contract knows is stored.
    const { list, ...view } = normalizeView(dto.list, dto);
    await this.dataSource.query(
      `INSERT INTO "table_views" ("user_id", "list_key", "project_id", "view")
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT ("user_id", "list_key")
       DO UPDATE SET "view" = EXCLUDED."view", "updatedAt" = now()`,
      [userId, list, project, JSON.stringify(view)],
    );
    return { list, ...view };
  }
}
