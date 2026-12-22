/**
 * FEAT-16a/b bulletin: GET answers the default layout (version 0) until a
 * save; PUT saves with optimistic versions (409 when stale) and refuses any
 * broken rule; board widgets need a project I can open; uploads are created
 * and deleted only with the internal secret, counted per kind, and leave
 * the layout when deleted; dashboardMode never touches the layout.
 */
import { API_TEST_DB, BASE_URL } from './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';
import { queryDb } from './int-db';
import { createProject } from './chat-fixtures';
import { API_CONTRACT } from '../src/common/api-contract';

const q = <T = any>(sql: string, params: unknown[] = []) =>
  queryDb<T>(BASE_URL, API_TEST_DB, sql, params);
const B = API_CONTRACT.bulletin;
const SECRET = 'bulletin-secret';
const HOST = 'https://store1.public.blob.vercel-storage.com';

describe('bulletin (FEAT-16a, FEAT-16b)', () => {
  let app: INestApplication;
  let U: TestUser;
  let V: TestUser;
  let mine: string;
  let theirs: string;
  const server = () => app.getHttpServer();
  const getLayout = (u: TestUser) =>
    request(server()).get('/api/dashboard/layout').set(bearer(u));
  const putLayout = (u: TestUser, body: object) =>
    request(server()).put('/api/dashboard/layout').set(bearer(u)).send(body);
  const userId = async (u: TestUser): Promise<string> =>
    (await q(`SELECT user_id FROM users WHERE username = $1`, [u.username]))[0]
      .user_id;
  const upload = async (
    u: TestUser,
    kind: 'sticker' | 'background',
    over: object = {},
    secret: string | null = SECRET,
  ) => {
    const req = request(server()).post('/api/uploads').set(bearer(u));
    if (secret) req.set('X-Internal-Secret', secret);
    return req.send({
      kind,
      url: `${HOST}/bulletin/${await userId(u)}/${kind}-${Math.random().toString(36).slice(2)}.png`,
      bytes: 1000,
      width: 100,
      height: 100,
      ...over,
    });
  };
  const del = (u: TestUser, id: string, secret: string | null = SECRET) => {
    const req = request(server()).delete(`/api/uploads/${id}`).set(bearer(u));
    if (secret) req.set('X-Internal-Secret', secret);
    return req;
  };

  beforeAll(async () => {
    process.env.INTERNAL_API_SECRET = SECRET;
    app = await createTestApp();
    U = await signupAndLogin(app, 'bl_u');
    V = await signupAndLogin(app, 'bl_v');
    mine = await createProject(app, U, 'Mine');
    theirs = await createProject(app, V, 'Theirs');
  });
  afterAll(async () => {
    delete process.env.INTERNAL_API_SECRET;
    await app.close();
  });

  it('BL1 the default layout until a save, then my saved one', async () => {
    const res = await getLayout(U);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      [...B.fields.layout].sort(),
    );
    expect(res.body.data.version).toBe(0);
    expect(res.body.data.wide.map((w: { id: string }) => w.id)).toEqual(
      B.defaultWide.map((w) => w.id),
    );
    const layout = res.body.data;
    const moved = {
      ...layout,
      // whitespace: the trend widget moves down to row 20
      wide: layout.wide.map((w: { id: string; y: number }) =>
        w.id === 'trend' ? { ...w, y: 20 } : w,
      ),
    };
    const saved = await putLayout(U, moved);
    expect(saved.status).toBe(200);
    expect(saved.body.data.version).toBe(1);
    const again = await getLayout(U);
    expect(
      again.body.data.wide.find((w: { id: string }) => w.id === 'trend').y,
    ).toBe(20);
    expect(again.body.data.version).toBe(1);
  });

  it('BL2 a stale version is 409 and changes nothing', async () => {
    const now = (await getLayout(U)).body.data;
    const stale = await putLayout(U, { ...now, version: now.version - 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toBe(B.messages.stale);
    const ok = await putLayout(U, now);
    expect(ok.body.data.version).toBe(now.version + 1);
  });

  it('BL3 broken rules are 400: size, bounds, overlap, phone ids', async () => {
    const now = (await getLayout(U)).body.data;
    const withWide = (wide: object[]) => putLayout(U, { ...now, wide });
    const first = now.wide[0];
    expect((await withWide([{ ...first, w: 7 }])).status).toBe(400);
    expect((await withWide([{ ...first, y: 39 }])).status).toBe(400);
    const overlap = await withWide([
      { ...first },
      { id: 'n', type: 'note', x: 0, y: 0, w: 2, h: 2, config: { text: '' } },
    ]);
    expect(overlap.status).toBe(400);
    expect(overlap.body.message).toContain('overlap');
    const phone = await putLayout(U, {
      ...now,
      phone: [{ id: 'ghost', size: 'full', hidden: false }],
    });
    expect(phone.status).toBe(400);
    expect((await getLayout(U)).body.data.version).toBe(now.version);
  });

  it("BL4 a board widget needs a project I can open; someone else's is 400", async () => {
    const now = (await getLayout(U)).body.data;
    const board = (projectId: string) => ({
      id: 'board1',
      type: 'board',
      x: 0,
      y: 30,
      w: 3,
      h: 6,
      config: { projectId },
    });
    const bad = await putLayout(U, {
      ...now,
      wide: [...now.wide, board(theirs)],
    });
    expect(bad.status).toBe(400);
    const good = await putLayout(U, {
      ...now,
      wide: [...now.wide, board(mine)],
    });
    expect(good.status).toBe(200);
    expect(good.body.data.phone.map((p: { id: string }) => p.id)).toContain(
      'board1',
    );
  });

  it('BL5 uploads need the internal secret; 1 MB sticker cap; my folder only', async () => {
    expect((await upload(U, 'sticker', {}, null)).status).toBe(403);
    expect((await upload(U, 'sticker', {}, 'wrong')).status).toBe(403);
    expect((await upload(U, 'sticker', { bytes: 1048577 })).status).toBe(400);
    const elsewhere = await upload(U, 'sticker', {
      url: `${HOST}/bulletin/${await userId(V)}/x.png`,
    });
    expect(elsewhere.status).toBe(400);
    const ok = await upload(U, 'background', { bytes: 5242880 });
    expect(ok.status).toBe(201);
    expect(Object.keys(ok.body.data).sort()).toEqual(
      [...B.fields.upload].sort(),
    );
    const list = await request(server()).get('/api/uploads').set(bearer(U));
    expect(list.body.data.map((x: { id: string }) => x.id)).toContain(
      ok.body.data.id,
    );
    const theirsList = await request(server())
      .get('/api/uploads')
      .set(bearer(V));
    expect(theirsList.body.data).toEqual([]);
  });

  it('BL6 at most 10 sticker images per account', async () => {
    const have = (
      await q(
        `SELECT count(*)::int AS n FROM user_uploads
      WHERE user_id = $1 AND kind = 'sticker'`,
        [await userId(U)],
      )
    )[0].n;
    for (let i = have; i < B.uploadLimits.sticker.count; i++)
      expect((await upload(U, 'sticker')).status).toBe(201);
    const over = await upload(U, 'sticker');
    expect(over.status).toBe(400);
    expect(over.body.message).toBe(B.messages.uploadLimit);
  });

  it('BL7 stickers and an image background save; deleting the image takes them off', async () => {
    const list = (await request(server()).get('/api/uploads').set(bearer(U)))
      .body.data;
    const sticker = list.find((x: { kind: string }) => x.kind === 'sticker');
    const bg = list.find((x: { kind: string }) => x.kind === 'background');
    const now = (await getLayout(U)).body.data;
    const s = (id: string, z: number) => ({
      id,
      uploadId: sticker.id,
      x: 10,
      y: 10,
      size: 96,
      rotate: -12,
      z,
    });
    const tooMany = await putLayout(U, {
      ...now,
      stickers: Array.from({ length: 11 }, (_, i) => s(`s${i}`, 1)),
    });
    expect(tooMany.status).toBe(400);
    expect((await putLayout(U, { ...now, stickers: [s('a', 0)] })).status).toBe(
      400,
    );
    const saved = await putLayout(U, {
      ...now,
      background: { kind: 'image', value: bg.id, soften: true },
      stickers: [s('a', 2), s('b', -1)],
    });
    expect(saved.status).toBe(200);
    // V can't use U's images
    const vNow = (await getLayout(V)).body.data;
    expect(
      (await putLayout(V, { ...vNow, stickers: [s('a', 1)] })).status,
    ).toBe(400);
    expect((await del(U, sticker.id, null)).status).toBe(403);
    expect((await del(V, sticker.id)).status).toBe(404);
    const gone = await del(U, sticker.id);
    expect(gone.status).toBe(200);
    expect(gone.body.data.url).toBe(sticker.url);
    await del(U, bg.id);
    const after = (await getLayout(U)).body.data;
    expect(after.stickers).toEqual([]);
    expect(after.background).toBeNull();
    expect(after.version).toBe(saved.body.data.version + 2);
  });

  it('BL8 switching dashboardMode keeps the saved layout', async () => {
    const before = (await getLayout(U)).body.data;
    for (const mode of ['bulletin', 'legacy', 'bulletin']) {
      const res = await request(server())
        .patch('/api/users/me/preferences')
        .set(bearer(U))
        .send({ dashboardMode: mode });
      expect(res.status).toBe(200);
    }
    expect((await getLayout(U)).body.data).toEqual(before);
  });

  it('BL9 the storage sweep learns only which files are still recorded (OPS-11)', async () => {
    const referenced = (urls: unknown, secret: string | null = SECRET) => {
      const req = request(server()).post('/api/internal/uploads/referenced');
      if (secret) req.set('X-Internal-Secret', secret);
      return req.send({ urls });
    };
    // the secret, before any body rule: no user token is needed or enough
    expect((await referenced([], null)).status).toBe(403);
    expect((await referenced('x'.repeat(10), null)).status).toBe(403);
    expect(
      (
        await request(server())
          .post('/api/internal/uploads/referenced')
          .set(bearer(U))
          .send({ urls: [] })
      ).status,
    ).toBe(403);
    expect((await referenced([], 'wrong')).status).toBe(403);
    expect((await referenced('not a list')).status).toBe(400);
    expect(
      (
        await referenced(
          Array.from(
            { length: B.uploadSweep.referencedMax + 1 },
            (_, i) => `${HOST}/bulletin/x/${i}.png`,
          ),
        )
      ).status,
    ).toBe(400);
    expect((await referenced([])).body.data).toEqual({ referenced: [] });

    const W = await signupAndLogin(app, 'bl_w');
    const kept = await upload(U, 'background');
    const purged = await upload(W, 'sticker');
    expect(kept.status).toBe(201);
    expect(purged.status).toBe(201);
    const stray = `${HOST}/bulletin/${await userId(U)}/never-recorded.png`;
    const urls = [kept.body.data.url, purged.body.data.url, stray];
    const before = await referenced(urls);
    expect(before.status).toBe(200);
    expect([...before.body.data.referenced].sort()).toEqual(
      [kept.body.data.url, purged.body.data.url].sort(),
    );
    // a purged account's rows go with it (cascade), so its files are strays
    await q(`DELETE FROM users WHERE user_id = $1`, [await userId(W)]);
    const after = await referenced(urls);
    expect(after.body.data.referenced).toEqual([kept.body.data.url]);
    await del(U, kept.body.data.id);
  });
});
