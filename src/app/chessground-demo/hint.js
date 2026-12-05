// @ts-check
/**
 * hint.js — the Hint button against the bot (QoL 12 of #95): Stockfish's best move for my side,
 * shown as an arrow. It uses the same bot as the opponent, at full strength with a short think.
 */

/** Full strength, half a second: strong enough to be a good hint, quick enough to wait for. */
export const HINT_LEVEL = Object.freeze({ skill: 20, movetime: 500 });

/**
 * The arrow Chessground draws for a hinted move.
 *
 * @param {string} uci - e.g. "g1f3" or "e7e8q"
 * @returns {import('@lichess-org/chessground/draw').DrawShape}
 */
export function hintArrow(uci) {
  const square = (/** @type {string} */ text) =>
    /** @type {import('@lichess-org/chessground/types').Key} */ (text);
  return { orig: square(uci.slice(0, 2)), dest: square(uci.slice(2, 4)), brush: 'blue' };
}

/**
 * The Hint button's label.
 *
 * @param {number} used - Hints used this game.
 * @param {boolean} thinking - Whether a hint is being worked out.
 * @returns {string}
 */
export function hintLabel(used, thinking) {
  if (thinking) {
    return 'Thinking…';
  }
  return used === 0 ? 'Hint' : `Hint (${used} used)`;
}
