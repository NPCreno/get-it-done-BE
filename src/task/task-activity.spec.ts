import { changesBetween } from './task-activity';
import { quote } from './task-comment-notify';

const base = {
  title: 'A',
  priority: 'Low',
  status: 'Pending',
  due: null,
  assignee: null,
  project: { project_id: 'p1', title: 'Launch' },
};

describe('changesBetween (FEAT-29)', () => {
  it('no difference, no line', () =>
    expect(changesBetween(base, { ...base })).toEqual([]));

  it('a line per change, with both values', () =>
    expect(
      changesBetween(base, { ...base, title: 'B', status: 'Complete' }),
    ).toEqual([
      { kind: 'title', from: 'A', to: 'B' },
      { kind: 'status', from: 'Pending', to: 'Complete' },
    ]));

  it('a renamed project is no move; a move that clears the assignee is one line', () => {
    expect(
      changesBetween(base, {
        ...base,
        project: { project_id: 'p1', title: 'Renamed' },
      }),
    ).toEqual([]);
    const assigned = { ...base, assignee: { user_id: 'u', username: 'sam' } };
    expect(
      changesBetween(assigned, { ...base, project: null }).map((c) => c.kind),
    ).toEqual(['project']);
  });
});

describe('quote (FEAT-29)', () => {
  it('one line, cut by characters, never through an emoji', () => {
    expect(quote('a\n\n b')).toBe('“a b”');
    expect(quote('😀'.repeat(5), 3)).toBe('“😀😀…”');
  });
});
