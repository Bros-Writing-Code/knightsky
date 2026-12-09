// @ts-check
// Pure logic for the My games screen: sorting, paging and board squares.
// No DOM here, so it runs under plain Vitest (no jsdom in this project).

/**
 * The opponent shown on a game card.
 * @typedef {object} Opponent
 * @property {string} name Display name, or the handle when there is none.
 * @property {string} handle Handle without the leading "@".
 */

/**
 * A live (clocked) game, as the listener (#62) will hand it to the screen.
 * @typedef {object} LiveGame
 * @property {string} id Stable id, e.g. the game record's AT URI.
 * @property {string} href Where "Back to the board" goes.
 * @property {Opponent} opponent
 * @property {string} control Time control label, e.g. "Blitz · 5 min + 3 sec".
 * @property {number} moveNumber Current full-move number.
 * @property {string} fen Current position.
 * @property {string[]} [lastMove] From and to squares of the last move, e.g. ["g8", "f6"].
 * @property {'white' | 'black'} yourColor
 * @property {boolean} yourTurn
 * @property {string} [phaseLabel] Status for pending invitations or writes.
 * @property {number | null} yourClockMs
 * @property {number | null} theirClockMs
 * @property {'white' | 'black' | null} [running] Side whose clock is running; null before the first move.
 */

/**
 * A correspondence (days per move) game.
 * @typedef {object} CorrespondenceGame
 * @property {string} id
 * @property {string} href
 * @property {Opponent} opponent
 * @property {string} fen
 * @property {string[]} [lastMove]
 * @property {'white' | 'black'} yourColor
 * @property {boolean} yourTurn
 * @property {string} lastMoveText e.g. "Played Nc6 · 2 h ago".
 * @property {string} [phaseLabel]
 * @property {number | null} msLeft Time left for whoever is to move.
 */

/**
 * One square of a mini board, in display order (top-left first).
 * @typedef {object} Square
 * @property {string} name e.g. "e4".
 * @property {boolean} light
 * @property {string | null} piece FEN letter, uppercase for white.
 * @property {boolean} highlighted Part of the last move.
 */

/** The most correspondence cards on one page; narrower screens show fewer. */
export const CORRESPONDENCE_PER_PAGE = 5;
export const DEFAULT_MAX_CORRESPONDENCE_PAGES = 4;
/** Correspondence games with less than this left are highlighted. */
export const URGENT_MS = 24 * 60 * 60 * 1000;

const FILES = 'abcdefgh';
const MS_PER_SECOND = 1000;
const MS_PER_HOUR = 60 * 60 * MS_PER_SECOND;
const HOURS_PER_DAY = 24;

/**
 * Sorts correspondence games by urgency: your move first, then least time left.
 * @param {CorrespondenceGame[]} games
 * @returns {CorrespondenceGame[]} A new array; the input is not changed.
 */
export function sortCorrespondence(games) {
  return [...games].sort(
    (a, b) =>
      Number(b.yourTurn) - Number(a.yourTurn) || (a.msLeft ?? Infinity) - (b.msLeft ?? Infinity),
  );
}

/**
 * Number of carousel pages, capped by the developer's limit.
 * @param {number} total Number of items.
 * @param {number} perPage
 * @param {number} [maxPages] Upper limit; Infinity when omitted.
 * @returns {number} At least 1, so an empty list still has a page.
 */
export function pageCount(total, perPage, maxPages = Infinity) {
  return Math.max(1, Math.min(Math.ceil(total / perPage), maxPages));
}

/**
 * How many cards fit side by side in one row, so the pager shows one row at any width.
 * @param {number} width Width of the row in px.
 * @param {number} minCard Narrowest a card may be, in px.
 * @param {number} gap Space between cards, in px.
 * @param {number} max Most cards on a page.
 * @returns {number} Between 1 and `max`, so even a very narrow row shows one card.
 */
export function cardsThatFit(width, minCard, gap, max) {
  const fit = Math.floor((width + gap) / (minCard + gap));
  return Math.min(max, Math.max(1, fit));
}

/**
 * Keeps a carousel index in range, wrapping past either end.
 * @param {number} index
 * @param {number} length
 * @returns {number}
 */
export function wrapIndex(index, length) {
  return ((index % length) + length) % length;
}

/**
 * Text for the correspondence pager, e.g. "6–8 of 8".
 * @param {number} page Zero-based page.
 * @param {number} perPage
 * @param {number} total Items reachable through the pager.
 * @returns {string}
 */
export function rangeLabel(page, perPage, total) {
  const first = page * perPage + 1;
  const last = Math.min(total, first + perPage - 1);
  return `${first}–${last} of ${total}`;
}

/**
 * Formats a chess clock, e.g. 251000 -> "4:11". Never negative.
 * @param {number | null} ms
 * @returns {string}
 */
export function formatClock(ms) {
  if (ms === null) {
    return '—';
  }
  const totalSeconds = Math.max(0, Math.ceil(ms / MS_PER_SECOND));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Short time-left text for a correspondence card, e.g. "5 h left" or "3 days left".
 * @param {number | null} ms
 * @returns {string}
 */
export function timeLeftLabel(ms) {
  if (ms === null) {
    return 'No deadline';
  }
  const hours = Math.max(0, Math.floor(ms / MS_PER_HOUR));
  if (hours < 1) {
    return 'under 1 h left';
  }
  if (hours < HOURS_PER_DAY) {
    return `${hours} h left`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  return days === 1 ? '1 day left' : `${days} days left`;
}

/**
 * Turns a FEN into 64 squares in display order for the given side.
 * @param {string} fen Only the placement field is read.
 * @param {'white' | 'black'} orientation The side shown at the bottom.
 * @param {string[]} [lastMove]
 * @returns {Square[]}
 */
export function boardSquares(fen, orientation, lastMove = []) {
  /** @type {Square[]} */
  const squares = [];
  fen
    .split(' ')[0]
    .split('/')
    .forEach((row, rowIndex) => {
      let file = 0;
      for (const char of row) {
        const empty = Number(char);
        const count = empty || 1;
        for (let i = 0; i < count; i++) {
          const name = FILES[file] + (8 - rowIndex);
          squares.push({
            name,
            light: (rowIndex + file) % 2 === 0,
            piece: empty ? null : char,
            highlighted: lastMove.includes(name),
          });
          file++;
        }
      }
    });
  return orientation === 'black' ? squares.reverse() : squares;
}
