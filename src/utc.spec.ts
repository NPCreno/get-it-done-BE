import { readFileSync } from 'fs';
import { join } from 'path';

/** R4a: the process runs in UTC, whatever the host zone (see utc.ts). */
describe('TZ=UTC guard', () => {
  const original = process.env.TZ;
  afterEach(() => {
    process.env.TZ = original;
  });

  it('forces UTC when the host is in Asia/Singapore', () => {
    // jest gives each file a copy of process.env, so the clock itself is not
    // switched here; test/utc.int-spec.ts checks real dates in a child process.
    process.env.TZ = 'Asia/Singapore';
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./utc');
    });
    expect(process.env.TZ).toBe('UTC');
  });

  it.each(['main.ts', 'data-source.ts'])(
    '%s imports ./utc before anything else',
    (file) => {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const firstImport = text
        .split('\n')
        .find((l) => /^\s*import\b/.test(l) || /require\(/.test(l));
      expect(firstImport?.trim()).toBe("import './utc';");
    },
  );
});
