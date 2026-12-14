import { landingSlot } from './task-position.service';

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
