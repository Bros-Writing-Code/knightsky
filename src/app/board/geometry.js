// @ts-check
/**
 * geometry.js — where squares are on screen (#194), for everything drawn over the board: the
 * coordinates, the king alert and the promotion picker. Shared by every board page.
 */

/** @typedef {'white' | 'black'} ColorName */

/** One square's width and height, in percent of the board. */
export const SQUARE = 12.5;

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
