import { API_CONTRACT } from 'src/common/api-contract';
import {
  BOARD_HEIGHT,
  completePhone,
  defaultLayout,
  layoutError,
  normalizeStored,
  Widget,
  wideError,
} from './layout-rules';
import { uploadLimitError, uploadUrlError } from './uploads.service';

const B = API_CONTRACT.bulletin;
const w = (over: Partial<Widget>): Widget => ({
  id: 'a',
  type: 'streak',
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  config: {},
  ...over,
});
const refs = {
  boards: new Set(['p1']),
  stickerUploads: new Set(['s1']),
  backgroundUploads: new Set(['b1']),
};
const base = () => {
  const { version: _v, ...l } = defaultLayout();
  return l;
};

describe('bulletin layout rules (FEAT-16a)', () => {
  it('the default layout passes every rule and fills phone in reading order', () => {
    const l = defaultLayout();
    expect(layoutError(l, refs)).toBeNull();
    expect(l.version).toBe(0);
    expect(l.phone.map((p) => p.id)).toEqual(
      [...l.wide].sort((a, b) => a.y - b.y || a.x - b.x).map((x) => x.id),
    );
    expect(l.phone.find((p) => p.id === 'wins')?.size).toBe('full');
    expect(l.phone.find((p) => p.id === 'streak')?.size).toBe('half');
  });

  it('every widget type has default inside min and max', () => {
    for (const t of B.widgetTypes) {
      const s = B.widgets[t];
      expect(s.default[0]).toBeGreaterThanOrEqual(s.min[0]);
      expect(s.default[1]).toBeGreaterThanOrEqual(s.min[1]);
      expect(s.default[0]).toBeLessThanOrEqual(s.max[0]);
      expect(s.default[1]).toBeLessThanOrEqual(s.max[1]);
    }
  });

  it('refuses sizes outside the type limits', () => {
    expect(wideError([w({ w: 2 })])).toContain('streak must be 3x2 to 6x2');
    expect(wideError([w({ w: 7 })])).toContain('streak');
    expect(wideError([w({ type: 'note', w: 2, h: 2 })])).toBeNull();
  });

  it('refuses widgets past column 12 or row 40', () => {
    expect(wideError([w({ x: 10 })])).toContain('outside');
    expect(wideError([w({ y: 39 })])).toContain('outside');
    expect(wideError([w({ y: 38 })])).toBeNull();
  });

  it('refuses overlaps, keeps touching widgets and whitespace', () => {
    expect(wideError([w({}), w({ id: 'b', type: 'focus', x: 2 })])).toContain(
      'overlap',
    );
    expect(wideError([w({}), w({ id: 'b', type: 'focus', x: 3 })])).toBeNull();
    expect(wideError([w({ y: 20 })])).toBeNull();
  });

  it('one of each single type; boards and notes repeat', () => {
    expect(wideError([w({}), w({ id: 'b', x: 3 })])).toContain('Only one');
    const board = (id: string, x: number) =>
      w({ id, type: 'board', x, w: 3, h: 4, config: { projectId: 'p1' } });
    expect(wideError([board('b1', 0), board('b2', 3)])).toBeNull();
    expect(wideError([w({}), w({})])).toContain('used twice');
  });

  it('board widgets need a project the user can open', () => {
    const l = base();
    l.wide.push(
      w({
        id: 'bd',
        type: 'board',
        x: 0,
        y: 10,
        w: 3,
        h: 4,
        config: { projectId: 'p2' },
      }),
    );
    expect(layoutError(l, refs)).toContain("can't open");
    l.wide[l.wide.length - 1].config.projectId = 'p1';
    expect(layoutError(l, refs)).toBeNull();
  });

  it('phone items are ids of the wide layout, once', () => {
    const l = base();
    l.phone = [{ id: 'nope', size: 'full', hidden: false }];
    expect(layoutError(l, refs)).toContain('not on the layout');
    l.phone = [
      { id: 'wins', size: 'full', hidden: false },
      { id: 'wins', size: 'half', hidden: true },
    ];
    expect(layoutError(l, refs)).toContain('twice');
  });

  it('completePhone drops unknown ids and appends missing ones', () => {
    const l = defaultLayout();
    const phone = completePhone(l.wide, [
      { id: 'month', size: 'half', hidden: true },
      { id: 'ghost', size: 'full', hidden: false },
    ]);
    expect(phone[0]).toEqual({ id: 'month', size: 'half', hidden: true });
    expect(phone).toHaveLength(l.wide.length);
  });

  it('backgrounds: theme and pattern names, or my background upload', () => {
    const l = base();
    l.background = { kind: 'theme', value: 'wash', soften: false };
    expect(layoutError(l, refs)).toBeNull();
    l.background = { kind: 'pattern', value: 'wash', soften: false };
    expect(layoutError(l, refs)).toContain('background');
    l.background = { kind: 'image', value: 'b1', soften: true };
    expect(layoutError(l, refs)).toBeNull();
    l.background = { kind: 'image', value: 's1', soften: true };
    expect(layoutError(l, refs)).toContain('background');
  });

  it('stickers: at most 10, my sticker uploads, inside the board', () => {
    const l = base();
    const s = (id: string, over = {}) => ({
      id,
      uploadId: 's1',
      x: 0,
      y: 0,
      size: 48,
      rotate: 0,
      z: 1,
      ...over,
    });
    l.stickers = Array.from({ length: 10 }, (_, i) => s(`s${i}`));
    expect(layoutError(l, refs)).toBeNull();
    l.stickers.push(s('s10'));
    expect(layoutError(l, refs)).toContain('at most 10');
    l.stickers = [s('x', { uploadId: 'b1' })];
    expect(layoutError(l, refs)).toContain("don't have");
    l.stickers = [s('x', { x: B.grid.width - 47 })];
    expect(layoutError(l, refs)).toContain('outside');
    l.stickers = [s('x', { y: BOARD_HEIGHT - 48 })];
    expect(layoutError(l, refs)).toBeNull();
  });

  it('normalizeStored keeps a valid row and repairs a broken one', () => {
    const l = defaultLayout();
    const kept = normalizeStored({ ...l, version: 4 });
    expect(kept.wide).toEqual(l.wide);
    expect(kept.version).toBe(4);
    const broken = normalizeStored({
      wide: [w({}), w({ id: 'b', type: 'focus', x: 1 })],
      phone: 'x',
      background: { kind: 'nope', value: 1 },
      stickers: [{ id: 's' }],
      version: 2,
    });
    expect(broken.wide).toEqual(defaultLayout().wide);
    expect(broken.background).toBeNull();
    expect(broken.stickers).toEqual([]);
    expect(broken.phone).toHaveLength(broken.wide.length);
  });
});

describe('bulletin upload rules (FEAT-16b)', () => {
  const host = 'https://abc123.public.blob.vercel-storage.com';
  it('accepts only my folder in the blob store', () => {
    expect(
      uploadUrlError(`${host}/bulletin/user-1/s-1.png`, 'user-1'),
    ).toBeNull();
    expect(
      uploadUrlError(`${host}/bulletin/user-2/s-1.png`, 'user-1'),
    ).toContain('folder');
    expect(uploadUrlError(`${host}/bulletin/user-1/`, 'user-1')).toContain(
      'folder',
    );
    expect(
      uploadUrlError('https://evil.example/bulletin/user-1/a.png', 'user-1'),
    ).toContain('store');
    expect(
      uploadUrlError(`${host}/bulletin/user-1/a.png?x=1`, 'user-1'),
    ).toContain('store');
    expect(
      uploadUrlError(
        `http://abc.public.blob.vercel-storage.com/bulletin/user-1/a.png`,
        'user-1',
      ),
    ).toContain('https');
    expect(uploadUrlError('not a url', 'user-1')).toContain('valid');
  });

  it('size and pixel limits per kind: 1 MB sticker, 5 MB background', () => {
    const dto = (kind: 'sticker' | 'background', bytes: number, px = 100) => ({
      kind,
      url: '',
      bytes,
      width: px,
      height: px,
    });
    expect(uploadLimitError(dto('sticker', 1048576))).toBeNull();
    expect(uploadLimitError(dto('sticker', 1048577))).toContain('1 MB');
    expect(uploadLimitError(dto('background', 5242880))).toBeNull();
    expect(uploadLimitError(dto('background', 5242881))).toContain('5 MB');
    expect(uploadLimitError(dto('sticker', 10, 2049))).toContain('2048 px');
  });
});
