import { afterEach, describe, expect, it, vi } from 'vitest';
import { alertKing } from '../kingAlert.js';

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
