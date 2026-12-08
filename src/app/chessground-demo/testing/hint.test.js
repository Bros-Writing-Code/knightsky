import { describe, expect, it, vi } from 'vitest';
import { resolveLevel } from '../../../bot/stockfish.js';
import { HINT_LEVEL, hintArrow, hintLabel, showHintMove } from '../hint.js';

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

  it('shows the move as an arrow and says it for screen readers', () => {
    const ground = {
      setAutoShapes: vi.fn(),
      state: { pieces: new Map([['g1', { role: 'knight' }]]) },
    };
    const announcer = { say: vi.fn() };

    showHintMove(ground, announcer, 'g1f3');

    expect(ground.setAutoShapes).toHaveBeenCalledWith([hintArrow('g1f3')]);
    expect(announcer.say).toHaveBeenCalledWith('Hint: knight to f3');
  });

  it('falls back to "piece" when the square is empty', () => {
    const ground = { setAutoShapes: vi.fn(), state: { pieces: new Map() } };
    const announcer = { say: vi.fn() };

    showHintMove(ground, announcer, 'e7e8q');

    expect(announcer.say).toHaveBeenCalledWith('Hint: piece to e8, promoting to a queen');
  });
});
