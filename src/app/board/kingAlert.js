// @ts-check
/**
 * kingAlert.js — feedback when a piece can't move because of check or a pin (QoL 8 of #95):
 * the king's square blinks red once and the board gives a small shake, like chess.com. The
 * shake is skipped for people who ask for reduced motion (see kingAlert.css). Shared by every
 * board page.
 */
import './kingAlert.css';

/** @typedef {'white' | 'black'} ColorName */

const SQUARE = 12.5; // percent of the board per square
const BLINK_MS = 600;
/** Each board's pending clean-up, so a new alert cancels the one before it. */
const cleanups = new WeakMap();

/**
 * Where a square is on screen, in squares from the top-left corner.
 *
 * @param {string} square - e.g. "e1"
 * @param {ColorName} orientation - Which side is at the bottom.
 * @returns {{ column: number, row: number }}
 */
export function screenPosition(square, orientation) {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square[1]) - 1;
  return orientation === 'white'
    ? { column: file, row: 7 - rank }
    : { column: 7 - file, row: rank };
}

/**
 * Blinks the king's square red once and shakes the board.
 *
 * @param {HTMLElement} board - The board element, already set up by Chessground.
 * @param {string} kingSquare - e.g. "e1"
 * @param {ColorName} orientation
 */
export function alertKing(board, kingSquare, orientation) {
  board.querySelector(':scope > .king-alert')?.remove();
  const { column, row } = screenPosition(kingSquare, orientation);
  const blink = document.createElement('div');
  blink.className = 'king-alert';
  blink.style.left = `${column * SQUARE}%`;
  blink.style.top = `${row * SQUARE}%`;
  board.append(blink);
  board.classList.remove('board-shake');
  void board.offsetWidth; // restart the animation if it's still running
  board.classList.add('board-shake');
  clearTimeout(cleanups.get(board));
  cleanups.set(
    board,
    setTimeout(() => {
      blink.remove();
      board.classList.remove('board-shake');
    }, BLINK_MS),
  );
}
