import { changesBetween, descriptionChange } from './task-activity';
import { quote } from './task-comment-notify';

const base = {
  title: 'A',
  priority: 'Low',
  status: 'Pending',
  due: null,
  start: null,
  description: null,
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

  it('a start makes one line of both days (FEAT-33)', () => {
    const bar = { ...base, start: '2026-01-04', due: '2026-01-08' };
    const days = { start: bar.start, due: bar.due };
    expect(changesBetween({ ...base, due: bar.due }, bar)).toEqual([
      { kind: 'dates', from: { start: null, due: bar.due }, to: days },
    ]);
    const moved = { ...bar, start: '2026-01-05', due: '2026-01-09' };
    expect(changesBetween(bar, moved).map((c) => c.kind)).toEqual(['dates']);
    expect(changesBetween(bar, base)).toEqual([
      { kind: 'dates', from: days, to: null },
    ]);
    expect(changesBetween(base, { ...base, due: bar.due })[0].kind).toBe('due');
  });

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

describe('descriptionChange (FEAT-30)', () => {
  const text = 'Intro\n- [ ] One\n  - [x] Two';
  const edited = { kind: 'description', from: null, to: {} };
  it('one box is a tick, both ways; the same text is nothing', () => {
    expect(descriptionChange(text, text.replace('[ ]', '[x]'))).toEqual({
      kind: 'check',
      from: { text: 'One', checked: false },
      to: { text: 'One', checked: true },
    });
    expect(
      descriptionChange(text, text.replace('[x]', '[ ]'))?.to,
    ).toMatchObject({ text: 'Two', checked: false });
    expect(descriptionChange(null, '')).toBeNull();
  });
  it('anything else is an edit', () => {
    expect(descriptionChange(text, `${text}!`)).toEqual(edited);
    expect(descriptionChange(text, `${text}\n`)).toEqual(edited);
    expect(descriptionChange('a', null)).toEqual(edited);
    expect(
      descriptionChange(text, text.replace('[ ]', '[x]').replace('Intro', 'I')),
    ).toEqual(edited);
  });
});

describe('quote (FEAT-29)', () => {
  it('one line, cut by characters, never through an emoji', () => {
    expect(quote('a\n\n b')).toBe('“a b”');
    expect(quote('😀'.repeat(5), 3)).toBe('“😀😀…”');
  });
});
