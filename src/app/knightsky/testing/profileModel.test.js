// Model tests use local game records and the real engine; no account or DOM is needed.

import { describe, it, expect } from 'vitest';
import { startedAt, finishedGames, gameStats, inspectGame, exportPGN } from '../profileModel.js';

// Position after 1. e4, including the en passant target.
const FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

/**
 * Creates a completed-game fixture, overriding only the fields relevant to a test.
 * @param {object} overrides Record value fields to replace.
 */
function record(overrides = {}) {
  return {
    uri: 'at://did:plc:player/app.knightsky.game/2222222222222',
    value: {
      status: 'ended',
      result: 'win',
      color: 'white',
      opponent: 'did:plc:opponent',
      termination: 'resignation',
      pgn: '1. e4',
      fen: FEN,
      ...overrides,
    },
  };
}

describe('startedAt', () => {
  it('decodes a valid record timestamp', () => {
    expect(startedAt(record().uri)).toEqual(new Date(0));
  });

  it('rejects invalid record keys', () => {
    expect(startedAt('at://did:plc:player/app.knightsky.game/invalid')).toBeNull();
  });
});

describe('finishedGames', () => {
  it('keeps completed games and excludes active or malformed games', () => {
    const completed = [record(), record({ result: 'loss' }), record({ result: 'draw' })];

    expect(
      finishedGames([
        ...completed,
        record({ status: 'active' }),
        record({ result: 'unknown' }),
        record({ color: 'unknown' }),
        record({ pgn: undefined }),
        record({ opponent: undefined }),
        record({ termination: undefined }),
        {},
      ]),
    ).toEqual(completed);
  });

  it('handles an empty history', () => {
    expect(finishedGames([])).toEqual([]);
  });
});

describe('gameStats', () => {
  it('counts wins, losses and draws', () => {
    expect(
      gameStats([record(), record(), record({ result: 'loss' }), record({ result: 'draw' })]),
    ).toEqual({
      total: 4,
      wins: 2,
      losses: 1,
      draws: 1,
    });
  });

  it('returns zero counts for an empty history', () => {
    expect(gameStats([])).toEqual({
      total: 0,
      wins: 0,
      losses: 0,
      draws: 0,
    });
  });
});

describe('inspectGame', () => {
  it('counts moves in a valid game', () => {
    expect(inspectGame(record())).toBe(1);
  });

  it('rejects illegal moves', () => {
    expect(inspectGame(record({ pgn: '1. e5' }))).toBeNull();
  });

  it('rejects a mismatched FEN', () => {
    expect(inspectGame(record({ fen: 'invalid' }))).toBeNull();
  });
});

describe('exportPGN', () => {
  it.each([
    ['white', 'win', '1-0'],
    ['white', 'loss', '0-1'],
    ['black', 'win', '0-1'],
    ['black', 'loss', '1-0'],
    ['white', 'draw', '1/2-1/2'],
    ['black', 'draw', '1/2-1/2'],
  ])('exports the correct result for %s %s', (color, result, token) => {
    const pgn = exportPGN(record({ color, result }), 'Player', 'Opponent');

    expect(pgn).toContain(`[Result "${token}"]`);
    expect(pgn).toContain(`[White "${color === 'white' ? 'Player' : 'Opponent'}"]`);
    expect(pgn).toContain(`[Black "${color === 'black' ? 'Player' : 'Opponent'}"]`);
    expect(pgn).toMatch(new RegExp(`1\\. e4 ${token}\\n$`));
  });

  it('replaces an existing result token', () => {
    const pgn = exportPGN(record({ pgn: '1. e4 *' }), 'Player', 'Opponent');

    expect(pgn.endsWith('1. e4 1-0\n')).toBe(true);
  });

  it('escapes quotes, backslashes and newlines in player names', () => {
    const pgn = exportPGN(record(), 'A"B\\C\nD', 'Opponent');

    expect(pgn).toContain('[White "A\\"B\\\\C D"]');
  });
});
