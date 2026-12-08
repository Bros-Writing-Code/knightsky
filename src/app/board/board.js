// @ts-check
/**
 * board.js — one Chessground setup for every board page (#210), so the demo page and the Play
 * screen can't drift apart: the same pieces (cburnett), the same board (brown), and the readable
 * coordinates from coordinates.js (#146) instead of Chessground's small ones.
 *
 * Chessground rebuilds the board's element whenever the board turns, which removes the
 * coordinates, so the board this returns draws them again after toggleOrientation() and after
 * set() with an orientation. Pages use it like a plain Chessground board.
 */
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { renderCoordinates } from './coordinates.js';

/** @typedef {import('@lichess-org/chessground/api').Api} Api */
/** @typedef {import('@lichess-org/chessground/config').Config} Config */

/**
 * @param {HTMLElement} element - Where the board goes.
 * @param {Config} [config] - Chessground's options; `coordinates` is always off.
 * @returns {Api}
 */
export function createBoard(element, config = {}) {
  const ground = Chessground(element, { ...config, coordinates: false });
  const drawCoordinates = () => renderCoordinates(element, ground.state.orientation);
  const { set, toggleOrientation } = ground;
  ground.set = (next) => {
    set(next);
    if (next.orientation !== undefined) {
      drawCoordinates();
    }
  };
  ground.toggleOrientation = () => {
    toggleOrientation();
    drawCoordinates();
  };
  drawCoordinates();
  return ground;
}
