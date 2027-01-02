/** FEAT-34: keyboard shortcuts in /api/users/me/preferences. */
import './int-env';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './int-app';
import { bearer, signupAndLogin, TestUser } from './int-auth';

describe('shortcuts (FEAT-34)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);
  afterAll(async () => {
    await app?.close();
  });
  const url = '/api/users/me/preferences';
  const get = (u: TestUser) =>
    request(app.getHttpServer()).get(url).set(bearer(u));
  const patch = (u: TestUser, body: object) =>
    request(app.getHttpServer()).patch(url).set(bearer(u)).send(body);

  it('SK1 saves, returns and resets them; other preferences stay', async () => {
    const u = await signupAndLogin(app, 'keys1');
    const other = await signupAndLogin(app, 'keys1b');
    const shortcuts = {
      single: false,
      tips: true,
      keys: { done: 'G', star: null, view: 'Mod+Shift+1', new: '+' },
    };
    const res = await patch(u, { shortcuts });
    expect(res.status).toBe(200);
    expect(res.body.data.shortcuts).toEqual(shortcuts);
    expect((await patch(u, { dashboardMode: 'legacy' })).status).toBe(200);
    expect((await get(u)).body.data.shortcuts).toEqual(shortcuts);
    expect((await get(other)).body.data.shortcuts).toBeNull();
    const reset = await patch(u, { shortcuts: null });
    expect(reset.status).toBe(200);
    expect(reset.body.data.shortcuts).toBeNull();
  });

  it('SK2 anything malformed is a 400 and changes nothing', async () => {
    const u = await signupAndLogin(app, 'keys2');
    const ok = { single: true, tips: true, keys: { done: 'G' } };
    await patch(u, { shortcuts: ok });
    for (const bad of [
      'G',
      [],
      {},
      { ...ok, extra: 1 },
      { ...ok, single: 'yes' },
      { ...ok, keys: [] },
      { ...ok, keys: { nope: 'G' } },
      { ...ok, keys: { done: 'g' } },
      { ...ok, keys: { done: '' } },
      { ...ok, keys: { done: 'GG' } },
      { ...ok, keys: { done: 'Shift+Mod+G' } },
      { ...ok, keys: { done: 7 } },
      { ...ok, keys: { done: 'G', star: 'G' } },
    ]) {
      const res = await patch(u, { shortcuts: bad });
      expect({ bad, status: res.status }).toEqual({ bad, status: 400 });
    }
    expect((await get(u)).body.data.shortcuts).toEqual(ok);
  });
});
