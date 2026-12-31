import cases from './repeat-rule.cases.json';
import {
  formatRule,
  isCalendarDate,
  parseRule,
  repeatDates,
} from './repeat-rule';

/** FEAT-25. The same cases run in get-it-done-FE. */
describe('repeat rule', () => {
  it.each(cases.cases)('$name', ({ rrule, start, query, dates }) => {
    const rule = parseRule(rrule);
    expect(rule).not.toBeNull();
    expect(formatRule(rule!)).toBe(rrule);
    expect(repeatDates(rule!, start, query)).toEqual(dates);
  });

  it.each(cases.refused)('refuses "%s"', (text) => {
    expect(parseRule(text)).toBeNull();
  });

  it('starting far back gives the same dates as walking there', () => {
    for (const { rrule, start } of cases.cases) {
      const rule = parseRule(rrule)!;
      const all = repeatDates(rule, start, { to: '2034-12-31' });
      for (const from of ['2027-02-28', '2028-02-29', '2031-07-01'])
        expect(repeatDates(rule, start, { from, to: '2034-12-31' })).toEqual(
          all.filter((d) => d >= from),
        );
    }
  });

  it('knows real dates', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('2027-2-9')).toBe(false);
  });
});
