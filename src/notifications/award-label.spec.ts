import { awardKeyFor } from './award-key';
import { awardKeyType, awardLabel, labelAwards } from './award-label';

describe('awardLabel (RD-5a)', () => {
  it('L1 every key form award-key.ts makes', () => {
    expect(awardLabel('streak:eq:1:2026-11-02')).toBe('1-day streak');
    expect(awardLabel('streak:eq:7:2026-11-02')).toBe('7-day streak');
    expect(awardLabel('achievement:eq:1')).toBe('First task done');
    expect(awardLabel('achievement:eq:50')).toBe('50 tasks done');
    expect(awardLabel('achievement:eq:1000')).toBe('1000 tasks done');
    expect(awardLabel('milestone:every:10:30')).toBe('30 tasks done');
  });

  it('L2 the keys awardKeyFor really builds get labels', () => {
    const streak = { type: 'streak', condition: { equals: 3 } } as const;
    const every = { type: 'milestone', condition: { every: 10 } } as const;
    const eq = { type: 'achievement', condition: { equals: 50 } } as const;
    const ctx = { streakStart: '2026-11-02' };
    expect(awardLabel(awardKeyFor(streak, 3, ctx)!)).toBe('3-day streak');
    expect(awardLabel(awardKeyFor(every, 50, ctx)!)).toBe('50 tasks done');
    expect(awardLabel(awardKeyFor(eq, 50, ctx)!)).toBe('50 tasks done');
  });

  it.each([
    'levelUp:eq:1',
    'reward:eq:20',
    'streak:eq:0:2026-11-02',
    'streak:eq:7',
    'streak:every:7:14',
    'achievement:eq:0',
    'achievement:eq:x',
    'achievement:every:10:20',
    'milestone:every:10',
    'milestone:eq:10',
    '',
    'nonsense',
  ])('L3 unknown key %p is null', (key) => {
    expect(awardLabel(key)).toBeNull();
  });

  it('L4 key type for logs is the first two parts only', () => {
    expect(awardKeyType('levelUp:eq:5')).toBe('levelUp:eq');
    expect(awardKeyType('streak:eq:7:2026-11-02')).toBe('streak:eq');
    expect(awardKeyType('nonsense')).toBe('nonsense');
  });
});

describe('labelAwards (RD-5a)', () => {
  it('L5 skips unknown keys, reports them, keeps the order', () => {
    const unknown: string[] = [];
    const out = labelAwards(
      [
        { key: 'achievement:eq:1', earnedAt: '2026-11-01T01:00:00.000Z' },
        { key: 'levelUp:eq:1', earnedAt: '2026-11-01T02:00:00.000Z' },
        { key: 'streak:eq:3:2026-11-01', earnedAt: '2026-11-03T01:00:00.000Z' },
      ],
      (k) => unknown.push(k),
    );
    expect(out).toEqual([
      {
        key: 'achievement:eq:1',
        label: 'First task done',
        earnedAt: '2026-11-01T01:00:00.000Z',
      },
      {
        key: 'streak:eq:3:2026-11-01',
        label: '3-day streak',
        earnedAt: '2026-11-03T01:00:00.000Z',
      },
    ]);
    expect(unknown).toEqual(['levelUp:eq:1']);
  });

  it('L6 one row per label, the earliest (achievement 50 and milestone 50)', () => {
    expect(
      labelAwards([
        { key: 'achievement:eq:50', earnedAt: '2026-11-05T01:00:00.000Z' },
        { key: 'milestone:every:10:50', earnedAt: '2026-11-05T01:00:00.000Z' },
        { key: 'streak:eq:1:2026-11-01', earnedAt: '2026-11-01T01:00:00.000Z' },
        { key: 'streak:eq:1:2026-11-09', earnedAt: '2026-11-09T01:00:00.000Z' },
      ]),
    ).toEqual([
      {
        key: 'achievement:eq:50',
        label: '50 tasks done',
        earnedAt: '2026-11-05T01:00:00.000Z',
      },
      {
        key: 'streak:eq:1:2026-11-01',
        label: '1-day streak',
        earnedAt: '2026-11-01T01:00:00.000Z',
      },
    ]);
  });

  it('L7 empty in, empty out', () => {
    expect(labelAwards([])).toEqual([]);
  });
});
