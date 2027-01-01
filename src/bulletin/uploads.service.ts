import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { API_CONTRACT } from 'src/common/api-contract';
import { CreateUploadDto } from './dto/upload.dto';
import { normalizeStored } from './layout-rules';

const B = API_CONTRACT.bulletin;

/** API_CONTRACT.bulletin.fields.upload */
export interface UploadOut {
  id: string;
  kind: (typeof B.uploadKinds)[number];
  url: string;
  bytes: number;
  width: number;
  height: number;
  createdAt: Date;
}

const COLUMNS = `"id", "kind", "url", "bytes", "width", "height", "createdAt"`;

/**
 * The file must sit in a Vercel Blob store under bulletin/<userId>/, where
 * only the FE server route writes. Pure, unit tested.
 */
export function uploadUrlError(url: string, userId: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'url is not a valid address.';
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port)
    return 'url must be a plain https address.';
  if (!u.hostname.endsWith(B.uploadHostSuffix) || u.search || u.hash)
    return 'url is not in the upload store.';
  const prefix = `/${B.uploadPathPrefix}/${encodeURIComponent(userId)}/`;
  const path = u.pathname;
  if (
    !path.startsWith(prefix) ||
    path.includes('..') ||
    path.length <= prefix.length
  )
    return 'url is not in your upload folder.';
  return null;
}

/** The first per-kind limit the upload breaks, or null. Pure. */
export function uploadLimitError(dto: CreateUploadDto): string | null {
  const lim = B.uploadLimits[dto.kind];
  if (dto.bytes > lim.bytes)
    return `A ${dto.kind} can be up to ${lim.bytes / 1048576} MB.`;
  if (dto.width > lim.pixels || dto.height > lim.pixels)
    return `A ${dto.kind} can be up to ${lim.pixels} px on each side.`;
  return null;
}

/**
 * FEAT-16b: the user's sticker and background images. Creating and
 * deleting go through the FE server route only (the controller checks the
 * internal secret); the file itself is stored and removed there.
 */
@Injectable()
export class UploadsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  list(userId: string): Promise<UploadOut[]> {
    return this.dataSource.query(
      `SELECT ${COLUMNS} FROM "user_uploads" WHERE "user_id" = $1
        ORDER BY "createdAt" DESC, "id"`,
      [userId],
    );
  }

  async create(userId: string, dto: CreateUploadDto): Promise<UploadOut> {
    const error = uploadUrlError(dto.url, userId) ?? uploadLimitError(dto);
    if (error) throw new BadRequestException(error);
    return this.dataSource.transaction(async (m) => {
      // One user's uploads are counted under a per-user lock, so two at
      // once can't both pass the count.
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `user_uploads:${userId}`,
      ]);
      const [{ n }]: { n: number }[] = await m.query(
        `SELECT count(*)::int AS n FROM "user_uploads"
          WHERE "user_id" = $1 AND "kind" = $2`,
        [userId, dto.kind],
      );
      if (n >= B.uploadLimits[dto.kind].count)
        throw new BadRequestException(B.messages.uploadLimit);
      const rows: UploadOut[] = await m.query(
        `INSERT INTO "user_uploads" ("user_id", "kind", "url", "bytes", "width", "height")
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
        [userId, dto.kind, dto.url, dto.bytes, dto.width, dto.height],
      );
      return rows[0];
    });
  }

  /**
   * OPS-11: the addresses among `urls` that a user_uploads row (or, FEAT-31,
   * a file on a task, also one in the trash) still points to (an account waiting for its 30-day purge still counts). The FE sweep
   * deletes the other files in the same folders once they are old enough.
   */
  async referenced(urls: string[]): Promise<string[]> {
    if (!urls.length) return [];
    const rows: { url: string }[] = await this.dataSource.query(
      `SELECT "url" FROM "user_uploads" WHERE "url" = ANY($1::text[])
       UNION SELECT "url" FROM "task_files" WHERE "url" = ANY($1::text[])`,
      [urls],
    );
    return rows.map((r) => r.url);
  }

  /**
   * Deletes the record and takes it off the layout (its stickers, or the
   * background when it was this image), bumping the version so an open tab
   * reloads instead of saving it back. Answers the url so the caller can
   * delete the file.
   */
  async remove(userId: string, id: string): Promise<{ url: string }> {
    return this.dataSource.transaction(async (m) => {
      const rows: { id: string; kind: string; url: string }[] = await m.query(
        `DELETE FROM "user_uploads"
          WHERE "user_id" = $1 AND "id"::text = $2 RETURNING "id", "kind", "url"`,
        [userId, id],
      );
      const gone = Array.isArray(rows[0])
        ? (rows[0] as typeof rows)[0]
        : rows[0];
      if (!gone) throw new NotFoundException(B.messages.uploadNotFound);
      const stored: Parameters<typeof normalizeStored>[0][] = await m.query(
        `SELECT "wide", "phone", "background", "stickers", "version"
           FROM "dashboard_layouts" WHERE "user_id" = $1 FOR UPDATE`,
        [userId],
      );
      if (stored.length) {
        const l = normalizeStored(stored[0]);
        const stickers = l.stickers.filter((s) => s.uploadId !== gone.id);
        const background =
          l.background?.kind === 'image' && l.background.value === gone.id
            ? null
            : l.background;
        if (
          stickers.length !== l.stickers.length ||
          background !== l.background
        )
          await m.query(
            `UPDATE "dashboard_layouts"
                SET "stickers" = $2::jsonb, "background" = $3::jsonb,
                    "version" = "version" + 1, "updatedAt" = now()
              WHERE "user_id" = $1`,
            [
              userId,
              JSON.stringify(stickers),
              background ? JSON.stringify(background) : null,
            ],
          );
      }
      return { url: gone.url };
    });
  }
}
