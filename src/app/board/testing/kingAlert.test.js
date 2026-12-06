import { afterEach, describe, expect, it, vi } from 'vitest';
import { alertKing, screenPosition } from '../kingAlert.js';

describe('screenPosition', () => {
  it('places squares for both orientations', () => {
    expect(screenPosition('e1', 'white')).toEqual({ column: 4, row: 7 });
    expect(screenPosition('e1', 'black')).toEqual({ column: 3, row: 0 });
    expect(screenPosition('a8', 'white')).toEqual({ column: 0, row: 0 });
  });
});

describe('alertKing', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('lets a second alert run its full shake, even when the first one ends during it', () => {
    vi.useFakeTimers();
    const element = () => ({ style: {}, remove: vi.fn() });
    vi.stubGlobal('document', { createElement: element });
    const classes = new Set();
    const board = {
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      querySelector: () => null,
      append: vi.fn(),
      offsetWidth: 0,
    };

    alertKing(board, 'e1', 'white');
    vi.advanceTimersByTime(550);
    alertKing(board, 'e1', 'white');
    vi.advanceTimersByTime(100); // the first alert's clean-up would have run by now
    expect(classes.has('board-shake')).toBe(true);
    vi.advanceTimersByTime(500);
    expect(classes.has('board-shake')).toBe(false);
  });
});
