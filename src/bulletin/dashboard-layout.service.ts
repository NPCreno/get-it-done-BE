import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { PutLayoutDto } from './dto/layout.dto';
import {
  defaultLayout,
  Layout,
  layoutError,
  normalizeStored,
  Widget,
} from './layout-rules';

const B = API_CONTRACT.bulletin;

interface Row {
  wide: unknown;
  phone: unknown;
  background: unknown;
  stickers: unknown;
  version: number;
}

const SELECT_ROW = `SELECT "wide", "phone", "background", "stickers", "version"
  FROM "dashboard_layouts" WHERE "user_id" = $1`;

/** The projects a board widget may show: owner or member of a live project. */
export async function usableProjects(
  m: EntityManager,
  userId: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows: { project_id: string }[] = await m.query(
    `SELECT p."project_id" FROM "project_entity" p
      WHERE p."project_id" = ANY($1::varchar[]) AND p."deletedAt" IS NULL
        AND (p."user_id" = $2 OR EXISTS (
          SELECT 1 FROM "project_members" pm
           WHERE pm."project_id" = p."project_id" AND pm."user_id" = $2))`,
    [ids, userId],
  );
  return new Set(rows.map((r) => r.project_id));
}

/** The user's upload ids of one kind. */
export async function uploadIds(
  m: EntityManager,
  userId: string,
  kind: 'sticker' | 'background',
): Promise<Set<string>> {
  const rows: { id: string }[] = await m.query(
    `SELECT "id" FROM "user_uploads" WHERE "user_id" = $1 AND "kind" = $2`,
    [userId, kind],
  );
  return new Set(rows.map((r) => r.id));
}

/** Maps the body explicitly (never spread a body). */
function fromDto(dto: PutLayoutDto): Omit<Layout, 'version'> {
  return {
    wide: dto.wide.map(
      (w): Widget => ({
        id: w.id,
        type: w.type,
        x: w.x,
        y: w.y,
        w: w.w,
        h: w.h,
        config:
          w.type === 'board'
            ? { projectId: w.config?.projectId ?? '' }
            : w.type === 'note'
              ? { text: w.config?.text ?? '' }
              : {},
      }),
    ),
    phone: dto.phone.map((p) => ({ id: p.id, size: p.size, hidden: p.hidden })),
    background: dto.background
      ? {
          kind: dto.background.kind,
          value: dto.background.value,
          soften: dto.background.soften,
        }
      : null,
    stickers: dto.stickers.map((s) => ({
      id: s.id,
      uploadId: s.uploadId,
      x: s.x,
      y: s.y,
      size: s.size,
      rotate: s.rotate,
      z: s.z,
    })),
  };
}

const projectIdsOf = (wide: readonly Widget[]) =>
  wide
    .filter((w) => w.type === 'board')
    .map((w) => w.config.projectId ?? '')
    .filter(Boolean);

/**
 * FEAT-16a: the user's bulletin layout. Today's mode (legacy or bulletin) is
 * a preference (AccountService); switching it never touches this row, so
 * going back to Bulletin shows the layout as it was left.
 */
@Injectable()
export class DashboardLayoutService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async get(userId: string): Promise<Layout> {
    const rows: Row[] = await this.dataSource.query(SELECT_ROW, [userId]);
    return rows.length ? normalizeStored(rows[0]) : defaultLayout();
  }

  /**
   * Replaces the layout when `dto.version` is the stored one (0 = never
   * saved). A board widget saved before stays valid after the user loses
   * the project, so one stale board never blocks the rest of the layout.
   */
  async put(userId: string, dto: PutLayoutDto): Promise<Layout> {
    const next = fromDto(dto);
    return this.dataSource.transaction(async (m) => {
      const stored: Row[] = await m.query(SELECT_ROW, [userId]);
      const before = stored.length ? normalizeStored(stored[0]) : null;
      if ((before?.version ?? 0) !== dto.version)
        throw new ConflictException(B.messages.stale);
      const boards = await usableProjects(m, userId, projectIdsOf(next.wide));
      for (const id of projectIdsOf(before?.wide ?? [])) boards.add(id);
      const error = layoutError(next, {
        boards,
        stickerUploads: await uploadIds(m, userId, 'sticker'),
        backgroundUploads: await uploadIds(m, userId, 'background'),
      });
      if (error) throw new BadRequestException(error);
      const params = [
        userId,
        JSON.stringify(next.wide),
        JSON.stringify(next.phone),
        next.background ? JSON.stringify(next.background) : null,
        JSON.stringify(next.stickers),
        dto.version,
      ];
      // The version in the WHERE (or the conflict) settles a race with
      // another tab that saved between our read and this write.
      const saved: unknown[] = await m.query(
        dto.version === 0
          ? `INSERT INTO "dashboard_layouts"
               ("user_id", "wide", "phone", "background", "stickers", "version")
             VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6 + 1)
             ON CONFLICT ("user_id") DO NOTHING RETURNING "version"`
          : `UPDATE "dashboard_layouts"
                SET "wide" = $2::jsonb, "phone" = $3::jsonb,
                    "background" = $4::jsonb, "stickers" = $5::jsonb,
                    "version" = $6 + 1, "updatedAt" = now()
              WHERE "user_id" = $1 AND "version" = $6
             RETURNING "version"`,
        params,
      );
      // UPDATE answers [rows, count]; INSERT answers rows.
      const row = Array.isArray(saved[0])
        ? (saved[0] as unknown[])[0]
        : saved[0];
      if (!row) throw new ConflictException(B.messages.stale);
      return normalizeStored({ ...next, version: dto.version + 1 });
    });
  }
}
