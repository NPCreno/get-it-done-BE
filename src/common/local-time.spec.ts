import { BadRequestException } from '@nestjs/common';
import {
  isValidTimeZone,
  localPeriods,
  parseTz,
  TimeZonePipe,
  zonedMidnight,
} from './local-time';

const iso = (d: Date) => d.toISOString();

describe('tz validation (R3a)', () => {
  it('accepts IANA names, UTC and old aliases Intl still knows', () => {
    for (const tz of [
      'UTC',
      'Etc/UTC',
      'Asia/Manila',
      'America/New_York',
      'America/Bogota',
      'Europe/London',
      'Asia/Calcutta',
    ])
      expect(isValidTimeZone(tz)).toBe(true);
  });

  it('rejects anything else', () => {
    for (const tz of [
      '',
      'Mars/Olympus',
      'Asia/Nowhere',
      'not a zone',
      "UTC'; DROP TABLE users; --",
      '+08:00',
      'a'.repeat(65),
      42,
      ['UTC', 'Asia/Manila'],
      null,
    ])
      expect(isValidTimeZone(tz)).toBe(false);
  });

  it('parseTz: absent is UTC, invalid is 400; the pipe does the same', () => {
    expect(parseTz(undefined)).toBe('UTC');
    expect(parseTz('')).toBe('UTC');
    expect(parseTz('Asia/Manila')).toBe('Asia/Manila');
    expect(() => parseTz('Mars/Olympus')).toThrow(BadRequestException);
    expect(() => parseTz(['UTC', 'UTC'])).toThrow(BadRequestException);
    const pipe = new TimeZonePipe();
    expect(pipe.transform(undefined)).toBe('UTC');
    expect(() => pipe.transform('nope')).toThrow(BadRequestException);
  });
});

describe('local week and month (R3a)', () => {
  it('UTC: Monday 00:00 to the next Monday', () => {
    const p = localPeriods(new Date('2026-11-30T12:00:00Z'), 'UTC'); // Monday
    expect(iso(p.weekStart)).toBe('2026-11-30T00:00:00.000Z');
    expect(iso(p.weekEnd)).toBe('2026-12-07T00:00:00.000Z');
    expect(iso(p.monthStart)).toBe('2026-11-01T00:00:00.000Z');
    expect(iso(p.monthEnd)).toBe('2026-12-01T00:00:00.000Z');
  });

  describe('UTC+8 (Asia/Manila) around Monday midnight', () => {
    const tz = 'Asia/Manila';
    it('Sunday 23:59 local is still the previous week', () => {
      // Sun 29 Nov 23:59 Manila = Sun 15:59 UTC
      const p = localPeriods(new Date('2026-11-29T15:59:00Z'), tz);
      expect(iso(p.weekStart)).toBe('2026-11-22T16:00:00.000Z'); // Mon 23 Nov 00:00 local
      expect(iso(p.weekEnd)).toBe('2026-11-29T16:00:00.000Z');
    });
    it('Monday 00:00 local starts the new week, though UTC is still Sunday', () => {
      const p = localPeriods(new Date('2026-11-29T16:00:00Z'), tz);
      expect(iso(p.weekStart)).toBe('2026-11-29T16:00:00.000Z'); // Mon 30 Nov 00:00 local
      expect(iso(p.weekEnd)).toBe('2026-12-06T16:00:00.000Z');
    });
    it('the local month starts on the 1st local, the day before in UTC', () => {
      // Tue 1 Dec 07:00 Manila = Mon 30 Nov 23:00 UTC
      const p = localPeriods(new Date('2026-11-30T23:00:00Z'), tz);
      expect(iso(p.monthStart)).toBe('2026-11-30T16:00:00.000Z');
      expect(iso(p.monthEnd)).toBe('2026-12-31T16:00:00.000Z');
    });
  });

  describe('UTC-5 around Monday midnight', () => {
    it('America/Bogota: Sunday 23:59 local is the previous week, though UTC is Monday', () => {
      // Sun 29 Nov 23:59 Bogota = Mon 30 Nov 04:59 UTC
      const p = localPeriods(
        new Date('2026-11-30T04:59:00Z'),
        'America/Bogota',
      );
      expect(iso(p.weekStart)).toBe('2026-11-23T05:00:00.000Z');
      expect(iso(p.weekEnd)).toBe('2026-11-30T05:00:00.000Z');
    });
    it('America/Bogota: Monday 00:00 local starts the new week', () => {
      const p = localPeriods(
        new Date('2026-11-30T05:00:00Z'),
        'America/Bogota',
      );
      expect(iso(p.weekStart)).toBe('2026-11-30T05:00:00.000Z');
    });
    it('America/New_York (EST, UTC-5 in winter) agrees', () => {
      const before = localPeriods(
        new Date('2026-11-30T04:59:59Z'),
        'America/New_York',
      );
      const after = localPeriods(
        new Date('2026-11-30T05:00:00Z'),
        'America/New_York',
      );
      expect(iso(before.weekEnd)).toBe('2026-11-30T05:00:00.000Z');
      expect(iso(after.weekStart)).toBe('2026-11-30T05:00:00.000Z');
    });
  });

  it('a DST change inside the week: each Monday uses its own offset', () => {
    // US DST starts Sun 8 Mar 2026: Mon 2 Mar is EST (-5), Mon 9 Mar EDT (-4)
    const p = localPeriods(
      new Date('2026-03-04T12:00:00Z'),
      'America/New_York',
    );
    expect(iso(p.weekStart)).toBe('2026-03-02T05:00:00.000Z');
    expect(iso(p.weekEnd)).toBe('2026-03-09T04:00:00.000Z');
  });

  it('zonedMidnight rolls over days and months like Date.UTC', () => {
    expect(iso(zonedMidnight(2026, 13, 1, 'UTC'))).toBe(
      '2027-01-01T00:00:00.000Z',
    );
    expect(iso(zonedMidnight(2026, 12, 0, 'Asia/Manila'))).toBe(
      '2026-11-29T16:00:00.000Z',
    );
  });
});
