import { describe, expect, it } from 'vitest';
import { nextFocus, pickerLayout } from '../promotion.js';

describe('pickerLayout', () => {
  it('drops down from the top edge: White promoting with White at the bottom', () => {
    expect(pickerLayout('b8', 'white')).toEqual({
      slots: [
        { piece: 'q', column: 1, row: 0 },
        { piece: 'n', column: 1, row: 1 },
        { piece: 'r', column: 1, row: 2 },
        { piece: 'b', column: 1, row: 3 },
      ],
      cancelRow: 4,
      down: true,
    });
  });

  it('rises from the bottom edge: Black promoting with White at the bottom', () => {
    const { slots, cancelRow, down } = pickerLayout('e1', 'white');
    expect(slots.map(({ column, row }) => [column, row])).toEqual([
      [4, 7],
      [4, 6],
      [4, 5],
      [4, 4],
    ]);
    expect(cancelRow).toBe(3);
    expect(down).toBe(false);
  });

  it('follows a flipped board', () => {
    // Playing Black: a8 is at the bottom right, h1 at the top left.
    expect(pickerLayout('a8', 'black').slots[0]).toEqual({ piece: 'q', column: 7, row: 7 });
    expect(pickerLayout('h1', 'black').slots[0]).toEqual({ piece: 'q', column: 0, row: 0 });
    expect(pickerLayout('h1', 'black').down).toBe(true);
  });
});

describe('nextFocus', () => {
  it('moves along the column in the direction it opens, wrapping around', () => {
    expect(nextFocus(0, 'ArrowDown', 5, true)).toBe(1);
    expect(nextFocus(4, 'ArrowDown', 5, true)).toBe(0);
    expect(nextFocus(0, 'ArrowUp', 5, true)).toBe(4);
    expect(nextFocus(0, 'ArrowUp', 5, false)).toBe(1);
  });

  it('ignores other keys', () => {
    expect(nextFocus(2, 'Tab', 5, true)).toBeNull();
  });
});
