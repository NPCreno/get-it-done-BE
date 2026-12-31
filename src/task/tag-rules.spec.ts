import { API_CONTRACT } from 'src/common/api-contract';
import { cleanTagName, nextTagColor, tagListProject } from './tag-rules';

const T = API_CONTRACT.tags;
const ok = (n: string) => new RegExp(T.namePattern, 'u').test(n);

describe('tag rules (FEAT-26)', () => {
  it('cleans a name and keeps its letters as typed', () => {
    expect(cleanTagName('  #Deep   work ')).toBe('Deep work');
    expect(cleanTagName('cafe\u0301')).toBe('caf\u00e9');
  });

  it('allows letters, numbers, spaces, - and _, 1 to 30', () => {
    for (const n of [
      'errand',
      'q1',
      'deep work',
      'a-b_c',
      '家事',
      'x'.repeat(30),
    ])
      expect([n, ok(n)]).toEqual([n, true]);
    for (const n of ['', '-', ' ', 'a#b', 'a,b', 'a/b', 'x'.repeat(31)])
      expect([n, ok(n)]).toEqual([n, false]);
  });

  it('gives a new tag the next unused color, then the least used', () => {
    expect(nextTagColor([])).toBe(T.newColors[0]);
    expect(nextTagColor([T.newColors[0]])).toBe(T.newColors[1]);
    expect(nextTagColor([T.newColors[1]])).toBe(T.newColors[0]);
    expect(nextTagColor([...T.newColors])).toBe(T.newColors[0]);
    expect(nextTagColor([...T.newColors, T.newColors[0]])).toBe(T.newColors[1]);
    expect([...T.newColors].sort()).toEqual([...T.colors].sort());
  });

  it('knows the lists that have a filter', () => {
    expect(tagListProject('today')).toBeNull();
    expect(tagListProject('starred-everywhere')).toBeNull();
    expect(tagListProject('project:p-1:up-next')).toBe('p-1');
    expect(tagListProject('project:p-1:board')).toBe('p-1');
    for (const bad of ['', 'month', 'project::board', 'project:p-1:x'])
      expect(tagListProject(bad)).toBeUndefined();
  });
});
