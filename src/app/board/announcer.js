// @ts-check
/**
 * announcer.js — one place where the board says out loud what it otherwise only shows or plays
 * (#196): why a piece can't move, the hint, the armed Resign button, a flipped board. It is a
 * visually hidden `aria-live="polite"` region, so screen readers read each message once and
 * sighted players see nothing new. Shared by every board page; the online page can reuse it
 * (#179).
 */
import './announcer.css';

/** @typedef {'white' | 'black'} ColorName */

/** Chessground role names, and the letters UCI uses for promotions. */
const PIECE_NAMES = /** @type {Record<string, string>} */ ({
  king: 'king',
  queen: 'queen',
  rook: 'rook',
  bishop: 'bishop',
  knight: 'knight',
  pawn: 'pawn',
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn',
});
/** @type {Record<ColorName, string>} */
const COLOR_LABELS = { white: 'White', black: 'Black' };

export const RESIGN_ARMED = 'Confirm resign? Press again to resign.';

/**
 * @param {'check' | 'pinned'} reason - From the game's whyNoMoves().
 * @returns {string}
 */
export function refusedMessage(reason) {
  return reason === 'check'
    ? "Can't move: your king is in check"
    : "Can't move: that piece is pinned";
}

/**
 * The hint in words, since the arrow can't be heard.
 *
 * @param {string} role - The moving piece, e.g. "knight" (Chessground's role).
 * @param {{ to: string, promotion: string }} move - From parseUci().
 * @returns {string} e.g. "Hint: knight to f3" or "Hint: pawn to e8, promoting to a queen"
 */
export function hintMessage(role, { to, promotion }) {
  const text = `Hint: ${PIECE_NAMES[role] ?? role} to ${to}`;
  return promotion ? `${text}, promoting to a ${PIECE_NAMES[promotion]}` : text;
}

/**
 * @param {ColorName} bottom - The side now at the bottom.
 * @returns {string}
 */
export function flipMessage(bottom) {
  return `Board flipped, ${COLOR_LABELS[bottom]} at the bottom`;
}

/**
 * One side's captured pieces and lead, for screen readers (the glyphs alone read badly).
 *
 * @param {{ captured: string[], plus: number }} side - Captured piece letters, most valuable
 *   first, and the lead in points.
 * @returns {string} e.g. "Captured: queen, 2 pawns. Up 9." or "" when there is nothing to say.
 */
export function materialMessage({ captured, plus }) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const piece of captured) {
    counts.set(piece, (counts.get(piece) ?? 0) + 1);
  }
  const names = [...counts].map(([piece, count]) =>
    count === 1 ? PIECE_NAMES[piece] : `${count} ${PIECE_NAMES[piece]}s`,
  );
  const parts = [];
  if (names.length > 0) {
    parts.push(`Captured: ${names.join(', ')}.`);
  }
  if (plus > 0) {
    parts.push(`Up ${plus}.`);
  }
  return parts.join(' ');
}

/**
 * Creates the live region and puts it in `parent`.
 *
 * @param {HTMLElement} parent - e.g. document.body or the page's <main>.
 */
export function createAnnouncer(parent) {
  const region = document.createElement('p');
  region.className = 'visually-hidden';
  region.setAttribute('aria-live', 'polite');
  parent.append(region);

  return {
    /**
     * Reads a message out. The same message twice in a row is read twice: the region is
     * emptied first, and the text set a moment later.
     *
     * @param {string} message
     */
    say(message) {
      region.textContent = '';
      setTimeout(() => {
        region.textContent = message;
      }, 50);
    },
  };
}
