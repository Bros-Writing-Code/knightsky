// @ts-check
// Helpers for driving the chessground board. Chessground draws squares as one
// background image, so there is no element per square: we click by coordinates.

import { expect } from '@playwright/test';

const FILES = 'abcdefgh';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * @param {Page} page
 * @param {string} square - e.g. "e2"
 * @returns {Promise<{ x: number, y: number }>} The square's centre in page pixels.
 */
async function squareCenter(page, square) {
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
 * tells main.js a moment later (setTimeout). Until main.js calls syncBoard, no
 * colour may move, so a click in that gap is ignored. The status line changes
 * only after main.js has played the move, so wait for that instead.
 *
 * @param {Page} page
 * @param {string} uci - e.g. "e2e4"
 */
export async function clickMove(page, uci) {
  const status = page.locator('#status');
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
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)]) {
    const { x, y } = await squareCenter(page, square);
    await page.mouse.click(x, y);
  }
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
