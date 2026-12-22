import { API_CONTRACT } from 'src/common/api-contract';

const B = API_CONTRACT.bulletin;

export type WidgetType = (typeof B.widgetTypes)[number];
export type PhoneSize = (typeof B.phoneSizes)[number];

/** API_CONTRACT.bulletin.fields.widget */
export interface Widget {
  id: string;
  type: WidgetType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** board: {projectId}; note: {text}; text: TextConfig; every other type: {} */
  config: {
    projectId?: string;
    text?: string;
    style?: TextStyle;
    align?: TextAlign;
    color?: TextColor;
    card?: boolean;
  };
}

export type TextStyle = (typeof B.textStyles)[number];
export type TextAlign = (typeof B.textAligns)[number];
export type TextColor = (typeof B.textColors)[number];

/**
 * FEAT-16g: a text widget's config from anything (a body or a stored row);
 * unknown values take the defaults (heading, centred, theme ink, no card).
 */
export function textConfig(c: Record<string, unknown>): Widget['config'] {
  const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T =>
    list.includes(v as T) ? (v as T) : d;
  return {
    text: typeof c.text === 'string' ? c.text.slice(0, B.noteMax) : '',
    style: pick(B.textStyles, c.style, 'heading'),
    align: pick(B.textAligns, c.align, 'center'),
    color: pick(B.textColors, c.color, 'ink'),
    card: c.card === true,
  };
}

/** The config a widget of `type` keeps; other keys are dropped. */
export function configFor(
  type: WidgetType,
  c: Record<string, unknown>,
): Widget['config'] {
  if (type === 'board')
    return { projectId: typeof c.projectId === 'string' ? c.projectId : '' };
  if (type === 'note')
    return {
      text: typeof c.text === 'string' ? c.text.slice(0, B.noteMax) : '',
    };
  if (type === 'text') return textConfig(c);
  return {};
}

/** API_CONTRACT.bulletin.fields.phoneItem */
export interface PhoneItem {
  id: string;
  size: PhoneSize;
  hidden: boolean;
}

/** API_CONTRACT.bulletin.fields.background; null = the plain page. */
export interface Background {
  kind: (typeof B.backgroundKinds)[number];
  /** a backgroundThemes / backgroundPatterns name, or a background upload id */
  value: string;
  soften: boolean;
}

/** API_CONTRACT.bulletin.fields.sticker */
export interface Sticker {
  id: string;
  uploadId: string;
  x: number;
  y: number;
  size: number;
  rotate: number;
  z: number;
}

/** API_CONTRACT.bulletin.fields.layout */
export interface Layout {
  wide: Widget[];
  phone: PhoneItem[];
  background: Background | null;
  stickers: Sticker[];
  version: number;
}

/** What a layout may point at, read from the database for this user. */
export interface LayoutRefs {
  stickerUploads: ReadonlySet<string>;
  backgroundUploads: ReadonlySet<string>;
  /** Projects the user may show as a board widget. */
  boards: ReadonlySet<string>;
}

const ID = new RegExp(B.idPattern);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** The pixel height of the board: maxRows rows and the gaps between them. */
export const BOARD_HEIGHT =
  B.grid.maxRows * B.grid.rowHeight + (B.grid.maxRows - 1) * B.grid.gap;

/** Below 900 px: half for the narrow widgets, full for the rest. */
export const phoneSizeFor = (w: Pick<Widget, 'w'>): PhoneSize =>
  w.w >= 6 ? 'full' : 'half';

/** Reading order: top to bottom, then left to right. */
export function readingOrder(wide: readonly Widget[]): Widget[] {
  return [...wide].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** phone, minus unknown and repeated ids, plus missing ones in reading order. */
export function completePhone(
  wide: readonly Widget[],
  phone: readonly PhoneItem[],
): PhoneItem[] {
  const ids = new Set(wide.map((w) => w.id));
  const seen = new Set<string>();
  const out: PhoneItem[] = [];
  for (const p of phone) {
    if (!ids.has(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  for (const w of readingOrder(wide)) {
    if (!seen.has(w.id))
      out.push({ id: w.id, size: phoneSizeFor(w), hidden: false });
  }
  return out;
}

export function defaultLayout(): Layout {
  const wide: Widget[] = B.defaultWide.map((w) => ({
    ...w,
    config: configFor(w.type, {}),
  }));
  return {
    wide,
    phone: completePhone(wide, []),
    background: null,
    stickers: [],
    version: 0,
  };
}

const overlaps = (a: Widget, b: Widget) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The first rule a wide layout breaks, or null. Pure. */
export function wideError(wide: readonly Widget[]): string | null {
  if (wide.length > B.maxWidgets)
    return `A layout holds at most ${B.maxWidgets} widgets.`;
  const ids = new Set<string>();
  const singles = new Set<string>();
  const repeatable = B.repeatable as readonly string[];
  for (const w of wide) {
    if (ids.has(w.id)) return `Widget id ${w.id} is used twice.`;
    ids.add(w.id);
    if (!repeatable.includes(w.type)) {
      if (singles.has(w.type)) return `Only one ${w.type} widget is allowed.`;
      singles.add(w.type);
    }
    const size = B.widgets[w.type];
    if (
      w.w < size.min[0] ||
      w.h < size.min[1] ||
      w.w > size.max[0] ||
      w.h > size.max[1]
    )
      return `${w.type} must be ${size.min[0]}x${size.min[1]} to ${size.max[0]}x${size.max[1]}.`;
    if (w.x < 0 || w.y < 0) return `Widget ${w.id} is outside the board.`;
    if (w.x + w.w > B.grid.cols || w.y + w.h > B.grid.maxRows)
      return `Widget ${w.id} is outside the board.`;
    if (w.type === 'board' && !w.config.projectId)
      return `Board widget ${w.id} needs a projectId.`;
  }
  for (let i = 0; i < wide.length; i++)
    for (let j = i + 1; j < wide.length; j++)
      if (overlaps(wide[i], wide[j]))
        return `Widgets ${wide[i].id} and ${wide[j].id} overlap.`;
  return null;
}

/** The first rule the layout breaks against what the user owns, or null. */
export function layoutError(l: Omit<Layout, 'version'>, refs: LayoutRefs) {
  const wideErr = wideError(l.wide);
  if (wideErr) return wideErr;
  for (const w of l.wide)
    if (w.type === 'board' && !refs.boards.has(w.config.projectId ?? ''))
      return `Board widget ${w.id} shows a project you can't open.`;
  const ids = new Set(l.wide.map((w) => w.id));
  const seen = new Set<string>();
  for (const p of l.phone) {
    if (!ids.has(p.id)) return `Phone item ${p.id} is not on the layout.`;
    if (seen.has(p.id)) return `Phone item ${p.id} is listed twice.`;
    seen.add(p.id);
  }
  const bg = l.background;
  if (bg) {
    const ok =
      bg.kind === 'theme'
        ? (B.backgroundThemes as readonly string[]).includes(bg.value)
        : bg.kind === 'pattern'
          ? (B.backgroundPatterns as readonly string[]).includes(bg.value)
          : refs.backgroundUploads.has(bg.value);
    if (!ok) return 'background.value is not one you can use.';
  }
  if (l.stickers.length > B.maxStickers)
    return `A board holds at most ${B.maxStickers} stickers.`;
  const stickerIds = new Set<string>();
  for (const s of l.stickers) {
    if (stickerIds.has(s.id)) return `Sticker id ${s.id} is used twice.`;
    stickerIds.add(s.id);
    if (!refs.stickerUploads.has(s.uploadId))
      return `Sticker ${s.id} uses an image you don't have.`;
    // FEAT-16h: up to `overhang` px past any edge.
    const o = B.sticker.overhang;
    if (
      s.x < -o ||
      s.y < -o ||
      s.x + s.size > B.grid.width + o ||
      s.y + s.size > BOARD_HEIGHT + o
    )
      return `Sticker ${s.id} is outside the board.`;
  }
  return null;
}

/**
 * FEAT-16g: fits widgets saved under older size rules (a 3x2 streak, a 4-wide
 * month) to today's: each one, in reading order, is clamped to its type's
 * min/max and into the grid, then moved down until it overlaps nothing placed
 * before it. A widget with no room left, a second copy of a single type or a
 * repeated id drops out. Pure; a layout that already fits comes back as is.
 */
export function repairWide(wide: readonly Widget[]): Widget[] {
  const out: Widget[] = [];
  const placedFor = new Map<Widget, Widget>();
  const ids = new Set<string>();
  const singles = new Set<string>();
  const repeatable = B.repeatable as readonly string[];
  for (const w of readingOrder(wide)) {
    if (ids.has(w.id)) continue;
    if (!repeatable.includes(w.type) && singles.has(w.type)) continue;
    const size = B.widgets[w.type];
    const clamp = (v: number, lo: number, hi: number) =>
      Math.min(hi, Math.max(lo, v));
    const ww = clamp(w.w, size.min[0], size.max[0]);
    const hh = clamp(w.h, size.min[1], size.max[1]);
    const x = clamp(w.x, 0, B.grid.cols - ww);
    let y = clamp(w.y, 0, B.grid.maxRows - hh);
    let placed: Widget | null = null;
    for (; y + hh <= B.grid.maxRows; y++) {
      const c: Widget = { ...w, x, y, w: ww, h: hh };
      if (!out.some((o) => overlaps(o, c))) {
        placed = c;
        break;
      }
    }
    if (!placed) continue;
    out.push(placed);
    placedFor.set(w, placed);
    ids.add(w.id);
    if (!repeatable.includes(w.type)) singles.add(w.type);
  }
  // Keep the stored order, so a fitting row comes back unchanged.
  return wide.filter((w) => placedFor.has(w)).map((w) => placedFor.get(w)!);
}

/**
 * A stored row read defensively (jsonb): broken entries drop out, so an
 * older or hand-edited row never breaks Today. Widgets are fitted to the
 * current size rules (repairWide); a wide list that still breaks a grid rule
 * falls back to the default; missing phone ids are appended.
 */
export function normalizeStored(row: {
  wide: unknown;
  phone: unknown;
  background: unknown;
  stickers: unknown;
  version: number;
}): Layout {
  const wide = repairWide(
    (Array.isArray(row.wide) ? row.wide : [])
      .map(readWidget)
      .filter((w): w is Widget => !!w),
  );
  const safeWide =
    Array.isArray(row.wide) && !wideError(wide) ? wide : defaultLayout().wide;
  const phone = (Array.isArray(row.phone) ? row.phone : [])
    .map(readPhone)
    .filter((p): p is PhoneItem => !!p);
  const stickers = (Array.isArray(row.stickers) ? row.stickers : [])
    .map(readSticker)
    .filter((s): s is Sticker => !!s)
    .slice(0, B.maxStickers);
  return {
    wide: safeWide,
    phone: completePhone(safeWide, phone),
    background: readBackground(row.background),
    stickers,
    version: row.version,
  };
}

function readWidget(v: unknown): Widget | null {
  if (!isObj(v) || typeof v.id !== 'string' || !ID.test(v.id)) return null;
  if (!(B.widgetTypes as readonly string[]).includes(v.type as string))
    return null;
  if (![v.x, v.y, v.w, v.h].every(isInt)) return null;
  const c = isObj(v.config) ? v.config : {};
  const type = v.type as WidgetType;
  const config = configFor(type, c);
  return {
    id: v.id,
    type,
    x: v.x as number,
    y: v.y as number,
    w: v.w as number,
    h: v.h as number,
    config,
  };
}

function readPhone(v: unknown): PhoneItem | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  return {
    id: v.id,
    size: v.size === 'half' ? 'half' : 'full',
    hidden: v.hidden === true,
  };
}

function readBackground(v: unknown): Background | null {
  if (!isObj(v) || typeof v.value !== 'string') return null;
  if (!(B.backgroundKinds as readonly string[]).includes(v.kind as string))
    return null;
  return {
    kind: v.kind as Background['kind'],
    value: v.value,
    soften: v.soften === true,
  };
}

function readSticker(v: unknown): Sticker | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.uploadId !== 'string')
    return null;
  if (![v.x, v.y, v.size, v.rotate, v.z].every(isInt)) return null;
  const size = v.size as number;
  return {
    id: v.id,
    uploadId: v.uploadId,
    // FEAT-16g: the board got shorter (10 px gaps); keep older stickers on it.
    // FEAT-16h: up to `overhang` px past any edge.
    x: Math.max(
      -B.sticker.overhang,
      Math.min(v.x as number, B.grid.width - size + B.sticker.overhang),
    ),
    y: Math.max(
      -B.sticker.overhang,
      Math.min(v.y as number, BOARD_HEIGHT - size + B.sticker.overhang),
    ),
    size,
    rotate: v.rotate as number,
    z: v.z as number,
  };
}
