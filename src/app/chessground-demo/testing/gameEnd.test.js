import { describe, expect, it } from 'vitest';
import { describeEnd, statusLine } from '../gameEnd.js';

/**
 * @param {Partial<import('../game.js').Status>} [fields]
 * @returns {import('../game.js').Status}
 */
const status = (fields = {}) => ({
  status: 'active',
  winner: null,
  drawReason: null,
  inCheck: false,
  ...fields,
});
const none = { timeLoser: null, resignedColor: null };

describe('describeEnd', () => {
  it('is null while the game is going', () => {
    expect(describeEnd({ ...none, status: status() })).toBeNull();
  });

  it('describes a win on time, by resignation and by checkmate', () => {
    expect(describeEnd({ ...none, timeLoser: 'black', status: status() })).toEqual({
      winner: 'white',
      result: 'White wins',
      reason: 'on time',
    });
    expect(describeEnd({ ...none, resignedColor: 'white', status: status() })).toEqual({
      winner: 'black',
      result: 'Black wins',
      reason: 'by resignation',
    });
    const mate = status({ status: 'checkmate', winner: 'black' });
    expect(describeEnd({ ...none, status: mate })?.reason).toBe('by checkmate');
  });

  it('takes the draw reason from the engine', () => {
    const draw = status({ status: 'draw', drawReason: 'fifty-move-rule' });
    expect(describeEnd({ ...none, status: draw })).toEqual({
      winner: null,
      result: 'Draw',
      reason: 'by the fifty-move rule',
    });
    const stalemate = status({ status: 'stalemate', drawReason: 'stalemate' });
    expect(describeEnd({ ...none, status: stalemate })?.reason).toBe('by stalemate');
  });
});

describe('statusLine', () => {
  it('says whose move it is, and check', () => {
    expect(statusLine(null, 'white', status())).toBe('White to move');
    expect(statusLine(null, 'black', status({ inCheck: true }))).toBe('Black to move, in check');
  });

  it('matches the game-over panel for every ending', () => {
    const line = (/** @type {Parameters<typeof describeEnd>[0]} */ game) =>
      statusLine(describeEnd(game), 'white', game.status);
    expect(line({ ...none, timeLoser: 'white', status: status() })).toBe('Black wins on time.');
    expect(line({ ...none, resignedColor: 'black', status: status() })).toBe(
      'White wins by resignation.',
    );
    expect(line({ ...none, status: status({ status: 'checkmate', winner: 'white' }) })).toBe(
      'Checkmate. White wins.',
    );
    const repeated = status({ status: 'draw', drawReason: 'threefold-repetition' });
    expect(line({ ...none, status: repeated })).toBe('Draw by threefold repetition.');
  });
});
