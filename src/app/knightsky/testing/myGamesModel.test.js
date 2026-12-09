import { describe, it, expect } from 'vitest';
import {
  CORRESPONDENCE_PER_PAGE,
  DEFAULT_MAX_CORRESPONDENCE_PAGES,
  URGENT_MS,
  boardSquares,
  cardsThatFit,
  formatClock,
  pageCount,
  rangeLabel,
  sortCorrespondence,
  timeLeftLabel,
  wrapIndex,
} from '../myGamesModel.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Builds a correspondence game with only the fields the sort reads.
 * @param {string} id
 * @param {boolean} yourTurn
 * @param {number} msLeft
 */
function game(id, yourTurn, msLeft) {
  return {
    id,
    href: `#${id}`,
    opponent: { name: id, handle: `${id}.bsky.social` },
    fen: START_FEN,
    yourColor: /** @type {'white'} */ ('white'),
    yourTurn,
    lastMoveText: '',
    msLeft,
  };
}

describe('constants', () => {
  it('flags games under 24 hours as urgent', () => {
    expect(URGENT_MS).toBe(DAY);
  });

  it('pages 5 cards at a time, up to 4 pages', () => {
    expect(CORRESPONDENCE_PER_PAGE).toBe(5);
    expect(DEFAULT_MAX_CORRESPONDENCE_PAGES).toBe(4);
  });
});

describe('sortCorrespondence', () => {
  it('puts your move first, then least time left', () => {
    const games = [
      game('theirsSoon', false, 1 * HOUR),
      game('yoursLate', true, 5 * DAY),
      game('theirsLate', false, 3 * DAY),
      game('yoursSoon', true, 2 * HOUR),
    ];
    expect(sortCorrespondence(games).map((g) => g.id)).toEqual([
      'yoursSoon',
      'yoursLate',
      'theirsSoon',
      'theirsLate',
    ]);
  });

  it('does not change the input array', () => {
    const games = [game('a', false, 2), game('b', true, 1)];
    sortCorrespondence(games);
    expect(games.map((g) => g.id)).toEqual(['a', 'b']);
  });

  it('handles an empty list', () => {
    expect(sortCorrespondence([])).toEqual([]);
  });
});

describe('cardsThatFit', () => {
  it('counts whole cards including the gaps between them', () => {
    // 5 cards of 200 px need 5 * 200 + 4 * 16 = 1064 px.
    expect(cardsThatFit(1064, 200, 16, 5)).toBe(5);
    expect(cardsThatFit(1063, 200, 16, 5)).toBe(4);
  });

  it('fits fewer cards on narrower rows', () => {
    expect(cardsThatFit(756, 200, 16, 5)).toBe(3); // iPad portrait
    expect(cardsThatFit(358, 150, 10, 5)).toBe(2); // phone
  });

  it('never shows more than the maximum', () => {
    expect(cardsThatFit(4000, 200, 16, 5)).toBe(5);
  });

  it('always shows at least one card, even when it does not fit', () => {
    expect(cardsThatFit(100, 150, 10, 5)).toBe(1);
    expect(cardsThatFit(0, 150, 10, 5)).toBe(1);
  });
});

describe('pageCount', () => {
  it('rounds up partial pages', () => {
    expect(pageCount(6, 5)).toBe(2);
    expect(pageCount(10, 5)).toBe(2);
    expect(pageCount(11, 5)).toBe(3);
  });

  it('returns 1 for an empty list', () => {
    expect(pageCount(0, 5)).toBe(1);
  });

  it('caps at the maximum', () => {
    expect(pageCount(99, 5, 4)).toBe(4);
  });
});

describe('wrapIndex', () => {
  it('keeps in-range indexes', () => {
    expect(wrapIndex(2, 4)).toBe(2);
  });

  it('wraps past either end', () => {
    expect(wrapIndex(4, 4)).toBe(0);
    expect(wrapIndex(-1, 4)).toBe(3);
    expect(wrapIndex(-5, 4)).toBe(3);
  });
});

describe('rangeLabel', () => {
  it('labels a full page', () => {
    expect(rangeLabel(0, 5, 8)).toBe('1–5 of 8');
  });

  it('labels a partial last page', () => {
    expect(rangeLabel(1, 5, 8)).toBe('6–8 of 8');
  });

  it('labels a single item', () => {
    expect(rangeLabel(0, 5, 1)).toBe('1–1 of 1');
  });
});

describe('formatClock', () => {
  it('formats minutes and padded seconds', () => {
    expect(formatClock(251000)).toBe('4:11');
    expect(formatClock(5 * 60 * 1000)).toBe('5:00');
    expect(formatClock(9000)).toBe('0:09');
  });

  it('rounds partial seconds up so 0:00 means time is out', () => {
    expect(formatClock(100)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
  });

  it('never shows a negative time', () => {
    expect(formatClock(-5000)).toBe('0:00');
  });

  it('shows more than 60 minutes as minutes', () => {
    expect(formatClock(90 * 60 * 1000)).toBe('90:00');
  });
});

describe('timeLeftLabel', () => {
  it('says under 1 h for less than an hour', () => {
    expect(timeLeftLabel(59 * 60 * 1000)).toBe('under 1 h left');
    expect(timeLeftLabel(-1)).toBe('under 1 h left');
  });

  it('uses hours below a day', () => {
    expect(timeLeftLabel(HOUR)).toBe('1 h left');
    expect(timeLeftLabel(23.9 * HOUR)).toBe('23 h left');
  });

  it('uses days from 24 hours on', () => {
    expect(timeLeftLabel(DAY)).toBe('1 day left');
    expect(timeLeftLabel(3.5 * DAY)).toBe('3 days left');
  });
});

describe('boardSquares', () => {
  it('returns 64 squares with a8 first for white', () => {
    const squares = boardSquares(START_FEN, 'white');
    expect(squares).toHaveLength(64);
    expect(squares[0]).toEqual({ name: 'a8', light: true, piece: 'r', highlighted: false });
    expect(squares[63]).toEqual({ name: 'h1', light: true, piece: 'R', highlighted: false });
  });

  it('colours a1 dark and h1 light', () => {
    const byName = Object.fromEntries(boardSquares(START_FEN, 'white').map((s) => [s.name, s]));
    expect(byName.a1.light).toBe(false);
    expect(byName.h1.light).toBe(true);
    expect(byName.e4.light).toBe(true);
  });

  it('expands empty squares from digits', () => {
    const byName = Object.fromEntries(boardSquares(START_FEN, 'white').map((s) => [s.name, s]));
    expect(byName.e4.piece).toBeNull();
    expect(byName.e1.piece).toBe('K');
    expect(byName.d8.piece).toBe('q');
  });

  it('puts h1 first when black is at the bottom', () => {
    const squares = boardSquares(START_FEN, 'black');
    expect(squares[0].name).toBe('h1');
    expect(squares[63].name).toBe('a8');
  });

  it('highlights the last move', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const highlighted = boardSquares(fen, 'white', ['e2', 'e4'])
      .filter((s) => s.highlighted)
      .map((s) => s.name);
    expect(highlighted.sort()).toEqual(['e2', 'e4']);
  });
});
