import { compareSeries, Occurrence, pickSeries } from './task-series';

const TODAY = '2026-12-16';

const occ = (
  template: number,
  date: string,
  status: Occurrence['status'] = 'Pending',
): Occurrence => ({ task_id: `t${template}-${date}`, template, date, status });

/** A daily series from `from` through `to`, all Pending. */
const daily = (template: number, from: string, to: string): Occurrence[] => {
  const out: Occurrence[] = [];
  for (let d = new Date(`${from}T00:00Z`); d <= new Date(`${to}T00:00Z`); ) {
    out.push(occ(template, d.toISOString().slice(0, 10)));
    d = new Date(d.getTime() + 86_400_000);
  }
  return out;
};

describe('pickSeries (BUG-10, direction B)', () => {
  it('shows one row for a daily series: today, with tomorrow next', () => {
    const [p, ...rest] = pickSeries(daily(1, TODAY, '2027-01-15'), TODAY);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({
      template: 1,
      task_id: `t1-${TODAY}`,
      due_today: true,
      done_today: false,
      next_date: '2026-12-17',
      missed: [],
    });
  });

  it('marks today done and keeps the next date', () => {
    const list = daily(1, TODAY, '2026-12-20');
    list[0].status = 'Complete';
    expect(pickSeries(list, TODAY)[0]).toMatchObject({
      due_today: true,
      done_today: true,
      next_date: '2026-12-17',
    });
  });

  it('shows the next open copy when nothing is due today', () => {
    const list = [occ(2, '2026-12-17'), occ(2, '2026-12-21')];
    expect(pickSeries(list, TODAY)[0]).toMatchObject({
      task_id: 't2-2026-12-17',
      occurrence_date: '2026-12-17',
      due_today: false,
      next_date: '2026-12-17',
    });
  });

  it('lists open missed days of the last 7 days only, oldest first', () => {
    const list = [
      occ(3, '2026-12-08'), // 8 days ago: not listed
      occ(3, '2026-12-09'),
      occ(3, '2026-12-14', 'Complete'),
      occ(3, '2026-12-15', 'Overdue'),
      occ(3, TODAY),
    ];
    expect(pickSeries(list, TODAY)[0].missed).toEqual([
      { task_id: 't3-2026-12-09', date: '2026-12-09' },
      { task_id: 't3-2026-12-15', date: '2026-12-15' },
    ]);
  });

  it('falls back to the latest missed copy when the series has ended', () => {
    const list = [occ(4, '2026-12-13'), occ(4, '2026-12-14')];
    expect(pickSeries(list, TODAY)[0]).toMatchObject({
      task_id: 't4-2026-12-14',
      due_today: false,
      next_date: null,
    });
  });

  it('drops a series with nothing to show', () => {
    expect(pickSeries([occ(5, '2026-12-14', 'Complete')], TODAY)).toEqual([]);
  });

  it('orders due today, then done today, then by next date', () => {
    const done = occ(6, TODAY, 'Complete');
    const picks = pickSeries(
      [occ(7, '2026-12-18'), done, occ(8, TODAY), occ(9, '2026-12-17')],
      TODAY,
    );
    expect(picks.map((p) => p.template)).toEqual([8, 6, 9, 7]);
    expect(compareSeries(picks[0], picks[0])).toBe(0);
  });
});
