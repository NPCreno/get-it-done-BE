import { fileUrlError } from './task-file.service';

describe('fileUrlError (FEAT-31)', () => {
  const host = 'https://store1.public.blob.vercel-storage.com';
  it('takes only a file in my own folder of the store', () => {
    expect(fileUrlError(`${host}/tasks/user-1/a-x1.png`, 'user-1')).toBeNull();
    expect(
      fileUrlError('local://files/tasks/user-1/a.png', 'user-1'),
    ).toBeNull();
    for (const url of [
      'nope',
      `${host}/tasks/user-2/a.png`,
      `${host}/tasks/user-1/`,
      `${host}/bulletin/user-1/a.png`,
      `${host}/tasks/user-1/../user-2/a.png`,
      `${host}/tasks/user-1/a.png?x=1`,
      `${host}:444/tasks/user-1/a.png`,
      'http://store1.public.blob.vercel-storage.com/tasks/user-1/a.png',
      'https://evil.example/tasks/user-1/a.png',
      'local://other/tasks/user-1/a.png',
      'file:///tasks/user-1/a.png',
    ])
      expect([url, fileUrlError(url, 'user-1')]).not.toEqual([url, null]);
  });
});
