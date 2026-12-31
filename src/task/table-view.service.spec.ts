import { normalizeView, tableProject } from './table-view.service';

describe('table views (FEAT-27)', () => {
  it('tableProject reads the list key', () => {
    expect(tableProject('all')).toBeNull();
    expect(tableProject('project:abc')).toBe('abc');
    for (const bad of ['today', 'project:', 'project:a:b', 'project:a b', ''])
      expect(tableProject(bad)).toBeUndefined();
  });

  it('an empty or broken row reads as the defaults', () => {
    const base = {
      filters: {
        status: 'open',
        priority: [],
        due: [],
        projects: [],
        tags: [],
        match: 'all',
      },
      sort: null,
      columns: [],
    };
    for (const bad of [null, 'x', 3, [], { filters: 'no', columns: {} }]) {
      expect(normalizeView('all', bad)).toEqual({
        list: 'all',
        ...base,
        group: 'project',
      });
      expect(normalizeView('project:p', bad).group).toBe('none');
    }
  });

  it('keeps known values, in contract order, and drops the rest', () => {
    expect(
      normalizeView('all', {
        filters: {
          status: 'done',
          priority: ['Low', 'None', 'High'],
          due: ['none', 'overdue'],
          projects: ['p1', 'p1', 4],
          tags: ['t'],
          match: 'any',
          extra: 1,
        },
        group: 'due',
        sort: { field: 'title', dir: 'sideways' },
        columns: [
          { id: 'title', width: 300, hidden: true },
          { id: 'due', width: 5, hidden: true },
          { id: 'due', width: 90, hidden: false },
          { id: 'gone' },
          null,
        ],
      }),
    ).toEqual({
      list: 'all',
      filters: {
        status: 'done',
        priority: ['Low', 'High'],
        due: ['overdue', 'none'],
        projects: ['p1'],
        tags: ['t'],
        match: 'any',
      },
      group: 'due',
      sort: { field: 'title', dir: 'asc' },
      columns: [
        { id: 'title', width: 300, hidden: false },
        { id: 'due', width: null, hidden: true },
      ],
    });
  });
});
