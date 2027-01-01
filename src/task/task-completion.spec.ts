import { readFileSync } from 'fs';
import { join } from 'path';
import { completedAtOnCreate, completedAtSetSql } from './task-completion';

describe('completedAt follows the status (R3a)', () => {
  it('a task created Complete gets a completion time; others none', () => {
    const now = new Date('2026-11-30T10:40:00Z');
    expect(completedAtOnCreate('Complete', now)).toBe(now);
    expect(completedAtOnCreate('Pending', now)).toBeNull();
    expect(completedAtOnCreate('Overdue', now)).toBeNull();
    expect(completedAtOnCreate(undefined, now)).toBeNull();
  });

  it('Complete keeps an existing time or sets now(); other statuses clear it', () => {
    expect(completedAtSetSql('Complete')).toBe(
      `COALESCE(CASE WHEN "status" = 'Complete' THEN "completedAt" END, now())`,
    );
    expect(completedAtSetSql('Pending')).toBe('NULL');
    expect(completedAtSetSql('Overdue')).toBe('NULL');
    // Fixed SQL only: an unexpected value never reaches the query text.
    expect(completedAtSetSql(`x'; DROP TABLE users; --`)).toBe('NULL');
  });

  /**
   * Every place that writes a task's status also writes completedAt. A new
   * status writer must use task-completion.ts (or be added here with why it
   * needs nothing).
   */
  it('every status writer sets completedAt', () => {
    const src = (f: string) => readFileSync(join(__dirname, f), 'utf8');
    const status = src('task-status.service.ts');
    expect(status).toMatch(
      /SET "status" = \$1[^`]*"completedAt" = \$\{completedAtSetSql\(status\)\}/,
    );
    const task = src('task.service.ts');
    expect(task).toMatch(/completedAt: completedAtOnCreate\(taskDto\.status\)/);
    expect(task).toMatch(/changes\.completedAt = \(\) => sql/);
    // Recurring instances start Pending: the column default (null) is right.
    // BUG-09a: the generator inserts in SQL (priority, status).
    // The priority is the series' own, Medium for series saved before it was stored.
    expect(src('taskGenerator.service.ts')).toMatch(
      /COALESCE\(\$11, 'Medium'\)[^,]*,\s*'Pending'/,
    );
  });
});
