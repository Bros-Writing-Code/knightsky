import { describe, expect, it } from 'vitest';
import { resolveLevel } from '../../../bot/stockfish.js';
import { HINT_LEVEL, hintArrow, hintLabel } from '../hint.js';

describe('hint', () => {
  it('asks the bot for a level it accepts', () => {
    expect(resolveLevel(HINT_LEVEL)).not.toHaveProperty('error');
  });

  it('draws the move as an arrow, promotion letter dropped', () => {
    expect(hintArrow('g1f3')).toEqual({ orig: 'g1', dest: 'f3', brush: 'blue' });
    expect(hintArrow('e7e8q')).toEqual({ orig: 'e7', dest: 'e8', brush: 'blue' });
  });

  it('labels the button with hints used', () => {
    expect(hintLabel(0, false)).toBe('Hint');
    expect(hintLabel(2, false)).toBe('Hint (2 used)');
    expect(hintLabel(2, true)).toBe('Thinking…');
  });
});
