// @ts-check
// Helpers for driving the chessground board. Chessground draws squares as one
// background image, so there is no element per square: we click by coordinates.

import { expect } from '@playwright/test';

const FILES = 'abcdefgh';

/** @typedef {import('@playwright/test').Page} Page */

/** The pieces at the start, in the form boardPieces returns. */
export const START_PIECES = (() => {
  /** @type {Record<string, string>} */
  const pieces = {};
  const backRank = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
  [...'abcdefgh'].forEach((file, index) => {
    pieces[`${file}1`] = `white ${backRank[index]}`;
    pieces[`${file}2`] = 'white pawn';
    pieces[`${file}7`] = 'black pawn';
    pieces[`${file}8`] = `black ${backRank[index]}`;
  });
  return pieces;
})();

/**
 * @param {Page} page
 * @param {string} square - e.g. "e2"
 * @returns {Promise<{ x: number, y: number }>} The square's centre in page pixels.
 */
async function squareCenter(page, square) {
  // Chessground caches the board's position and forgets it on the page's next scroll event,
  // which the browser sends with the next animation frame. Clicking a button below the board
  // scrolls the page, so a board click right after it would land on the square the cached
  // position points to, a few rows off. Waiting two frames lets the scroll event come first.
  await page.evaluate(async () => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await nextFrame();
    await nextFrame();
  });
  const board = page.locator('cg-board');
  const box = await board.boundingBox();
  if (!box) {
    throw new Error('Board is not visible');
  }
  const orientation = (await page.locator('.cg-wrap').getAttribute('class'))?.includes(
    'orientation-black',
  )
    ? 'black'
    : 'white';
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  const column = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  const size = box.width / 8;
  return { x: box.x + (column + 0.5) * size, y: box.y + (row + 0.5) * size };
}

/**
 * Plays a move the way a player does: click the piece, then click the target,
 * then wait until the app has taken the move.
 *
 * Waiting on the board is not enough: chessground moves the piece at once but
 * tells the page a moment later (setTimeout), and a click in that gap is
 * ignored. The status line changes only after the page has played the move, so
 * wait for that instead. For two players on the Play screen, where the status
 * line names the side to move after every move.
 *
 * @param {Page} page
 * @param {string} uci - e.g. "e2e4"
 */
export async function clickMove(page, uci) {
  const status = page.locator('#game-status');
  const before = await status.textContent();
  await clickSquares(page, uci);
  await expect(status, `move ${uci} to be played`).not.toHaveText(before ?? '');
}

/**
 * Clicks the piece, then the target, without waiting for the move to be played.
 * Use it when something else must happen first, such as the promotion picker.
 *
 * @param {Page} page
 * @param {string} uci - e.g. "b7a8"
 */
export async function clickSquares(page, uci) {
  await clickSquare(page, uci.slice(0, 2));
  await clickSquare(page, uci.slice(2, 4));
}

/**
 * Clicks one square, for example to select a piece and see its legal squares.
 *
 * @param {Page} page
 * @param {string} square - e.g. "g1"
 */
export async function clickSquare(page, square) {
  const { x, y } = await squareCenter(page, square);
  await page.mouse.click(x, y);
}

/**
 * Drags a piece from one square to another and drops it.
 *
 * @param {Page} page
 * @param {string} from
 * @param {string} to
 */
export async function dragPiece(page, from, to) {
  const start = await squareCenter(page, from);
  const end = await squareCenter(page, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
}

/**
 * Reads which piece the board shows on each square.
 * `cgKey` is the square chessground stores on each piece element; it is not a
 * public API, so if a chessground upgrade breaks these tests, look here first.
 *
 * @param {Page} page
 * @returns {Promise<Record<string, string>>} e.g. { e2: "white pawn" }
 */
export function boardPieces(page) {
  return page.evaluate(() => {
    /** @type {Record<string, string>} */
    const pieces = {};
    for (const piece of document.querySelectorAll('cg-board piece')) {
      const key = /** @type {any} */ (piece).cgKey;
      // Pieces that are being animated away or dragged are not on a square.
      if (key && !piece.classList.contains('fading') && !piece.classList.contains('ghost')) {
        pieces[key] = piece.className.replace(/\s*(anim|dragging)\b/g, '').trim();
      }
    }
    return pieces;
  });
}

/**
 * Lists the squares chessground marks with a class, such as the legal targets
 * of the selected piece (`move-dest`) or the king in check (`check`).
 * Uses `cgKey` like boardPieces does.
 *
 * Two chessground details matter here:
 * - It redraws on the next animation frame, not when the game changes, so the
 *   status line can update before the squares do. Waiting two frames lets any
 *   pending redraw run first. This also makes an empty result meaningful.
 * - It hides squares it no longer needs instead of removing them, to reuse
 *   them later (`display: none`). Hidden squares are leftovers, so they are skipped.
 *
 * @param {Page} page
 * @param {string} className
 * @returns {Promise<string[]>} Sorted square names, e.g. ["e3", "e4"].
 */
export function markedSquares(page, className) {
  return page.evaluate(async (name) => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await nextFrame();
    await nextFrame();
    const squares = document.querySelectorAll(`cg-board square.${name}`);
    return [...squares]
      .filter((square) => /** @type {HTMLElement} */ (square).style.display !== 'none')
      .map((square) => /** @type {any} */ (square).cgKey)
      .sort();
  }, className);
}

/**
 * What the page last said to screen readers: the visually hidden live region that
 * src/app/board/announcer.js adds to every board page.
 *
 * @param {Page} page
 */
export function announcement(page) {
  return page.locator('p.visually-hidden[aria-live="polite"]');
}
