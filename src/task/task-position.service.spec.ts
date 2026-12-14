import {
  freeSlot,
  keysHealthy,
  landingSlot,
  MAX_KEY_LENGTH,
} from './task-position.service';

const board = [
  { task_id: 'a', position: 'F' },
  { task_id: 'b', position: 'V' },
  { task_id: 'c', position: 'k' },
];

describe('landingSlot (FEAT-15a)', () => {
  it('after beforeId', () => {
    expect(landingSlot(board, 'a')).toEqual({ lo: 'F', hi: 'V' });
    expect(landingSlot(board, 'c')).toEqual({ lo: 'k', hi: null });
  });
  it('before afterId', () => {
    expect(landingSlot(board, undefined, 'a')).toEqual({ lo: null, hi: 'F' });
    expect(landingSlot(board, undefined, 'c')).toEqual({ lo: 'V', hi: 'k' });
  });
  it('top when neither is sent; empty board', () => {
    expect(landingSlot(board)).toEqual({ lo: null, hi: 'F' });
    expect(landingSlot([])).toEqual({ lo: null, hi: null });
  });
  it('beforeId wins when both are sent; an unknown id is null', () => {
    expect(landingSlot(board, 'a', 'c')).toEqual({ lo: 'F', hi: 'V' });
    expect(landingSlot(board, 'x')).toBeNull();
    expect(landingSlot(board, undefined, 'x')).toBeNull();
    expect(landingSlot(board, 'a', 'x')).toBeNull();
  });
});

describe('landingSlot groups (FEAT-15a, Qodo)', () => {
  const open = [
    { task_id: 'a', position: 'F' },
    { task_id: 'c', position: 'k' },
  ];
  const done = new Set(['b']); // Complete card with key 'V' sits between a and c
  it('a neighbour from the Complete group puts an open card at the bottom', () => {
    expect(landingSlot(open, undefined, 'b', done, 'bottom')).toEqual({
      lo: 'k',
      hi: null,
    });
    expect(landingSlot(open, 'b', undefined, done, 'bottom')).toEqual({
      lo: 'k',
      hi: null,
    });
  });
  it('a neighbour from the open group puts a Complete card at the top', () => {
    const completed = [{ task_id: 'b', position: 'V' }];
    expect(
      landingSlot(completed, 'c', undefined, new Set(['a', 'c']), 'top'),
    ).toEqual({ lo: null, hi: 'V' });
  });
  it('an id on neither group is still rejected', () => {
    expect(landingSlot(open, 'zz', undefined, done)).toBeNull();
    expect(landingSlot(open, undefined, 'zz', done)).toBeNull();
  });
});

describe('keysHealthy (FEAT-15a, Qodo)', () => {
  it('needs every key valid, distinct and in order', () => {
    expect(keysHealthy([])).toBe(true);
    expect(keysHealthy([{ position: 'F' }, { position: 'V' }])).toBe(true);
    expect(keysHealthy([{ position: null }, { position: 'V' }])).toBe(false);
    expect(keysHealthy([{ position: 'V' }, { position: 'V' }])).toBe(false);
    expect(keysHealthy([{ position: 'V' }, { position: 'F' }])).toBe(false);
    expect(keysHealthy([{ position: 'F0' }])).toBe(false);
    expect(keysHealthy([{ position: 'F'.repeat(600) }])).toBe(false);
  });
  it('a valid key longer than MAX_KEY_LENGTH is not healthy', () => {
    const long = 'V' + '0'.repeat(MAX_KEY_LENGTH) + '1';
    expect(keysHealthy([{ position: 'F' }, { position: long }])).toBe(false);
    const max = 'V' + '0'.repeat(MAX_KEY_LENGTH - 2) + '1';
    expect(keysHealthy([{ position: 'F' }, { position: max }])).toBe(true);
  });
});

describe('freeSlot (FEAT-15a, Qodo round 2)', () => {
  const all = [{ position: 'F' }, { position: 'V' }, { position: 'k' }];
  it('leaves a slot no other card sits in', () => {
    expect(freeSlot(all, { lo: 'F', hi: 'V' })).toEqual({ lo: 'F', hi: 'V' });
  });
  it('an empty group on a board of the other group: next to the others', () => {
    expect(freeSlot([{ position: 'V' }], { lo: null, hi: null })).toEqual({
      lo: null,
      hi: 'V',
    });
  });
  it('stays next to the group neighbour: above hi, else below lo', () => {
    // the group is F and k; V (other group) sits between them
    expect(freeSlot(all, { lo: 'F', hi: 'k' })).toEqual({ lo: 'V', hi: 'k' });
    expect(freeSlot(all, { lo: 'F', hi: null })).toEqual({ lo: 'F', hi: 'V' });
  });
});
