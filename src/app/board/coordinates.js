// @ts-check
/**
 * coordinates.js — readable board coordinates like chess.com (QoL 6 of #95). Rank numbers sit in
 * the top-left corner of the left column's squares and file letters in the bottom-right corner
 * of the bottom row's squares, each in the opposite square's colour so it reads on both. Shared
 * by every board page; turn Chessground's own small coordinates off (`coordinates: false`).
 */
import './coordinates.css';

/** @typedef {'white' | 'black'} ColorName */
/**
 * @typedef {Object} CoordinateLabel
 * @property {string} text - "1"–"8" or "a"–"h"
 * @property {'rank' | 'file'} kind
 * @property {number} column - Screen column of its square, 0 at the left.
 * @property {number} row - Screen row of its square, 0 at the top.
 * @property {boolean} onLight - Whether its square is a light square.
 */

const FILES = 'abcdefgh';
const SQUARE = 12.5; // percent of the board per square

/**
 * The 16 labels for a board orientation: ranks down the left edge, files along the bottom.
 *
 * @param {ColorName} orientation - Which side is at the bottom.
 * @returns {CoordinateLabel[]}
 */
export function coordinateLabels(orientation) {
  const white = orientation === 'white';
  /** @param {number} file 0 = a  @param {number} rank 0 = rank 1 */
  const onLight = (file, rank) => (file + rank) % 2 === 1; // a1 is dark
  const labels = [];
  for (let row = 0; row < 8; row += 1) {
    const rank = white ? 7 - row : row;
    const file = white ? 0 : 7;
    labels.push({
      text: String(rank + 1),
      kind: 'rank',
      column: 0,
      row,
      onLight: onLight(file, rank),
    });
  }
  for (let column = 0; column < 8; column += 1) {
    const file = white ? column : 7 - column;
    const rank = white ? 0 : 7;
    labels.push({ text: FILES[file], kind: 'file', column, row: 7, onLight: onLight(file, rank) });
  }
  return /** @type {CoordinateLabel[]} */ (labels);
}

/**
 * Draws the coordinates on a board, replacing any drawn before (call it again after the board
 * flips).
 *
 * @param {HTMLElement} board - The board element, already set up by Chessground.
 * @param {ColorName} orientation
 */
export function renderCoordinates(board, orientation) {
  board.querySelector(':scope > .board-coordinates')?.remove();
  const layer = document.createElement('div');
  layer.className = 'board-coordinates';
  layer.setAttribute('aria-hidden', 'true'); // screen readers get squares from the move list
  for (const { text, kind, column, row, onLight } of coordinateLabels(orientation)) {
    const label = document.createElement('span');
    label.className = `${kind} ${onLight ? 'on-light' : 'on-dark'}`;
    label.textContent = text;
    label.style.left = `${column * SQUARE}%`;
    label.style.top = `${row * SQUARE}%`;
    layer.append(label);
  }
  board.append(layer);
}
