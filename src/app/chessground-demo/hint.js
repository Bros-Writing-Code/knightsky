// @ts-check
/**
 * hint.js — the Hint button against the bot (QoL 12 of #95): Stockfish's best move for my side,
 * shown as an arrow. It uses the same bot as the opponent, at full strength with a short think.
 */
import { hintMessage } from '../board/announcer.js';
import { parseUci } from '../board/uci.js';

/** Full strength, half a second: strong enough to be a good hint, quick enough to wait for. */
export const HINT_LEVEL = Object.freeze({ skill: 20, movetime: 500 });

/**
 * The arrow Chessground draws for a hinted move.
 *
 * @param {string} uci - e.g. "g1f3" or "e7e8q"
 * @returns {import('@lichess-org/chessground/draw').DrawShape}
 */
export function hintArrow(uci) {
  const { from, to } = parseUci(uci);
  return { orig: from, dest: to, brush: 'blue' };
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

/**
 * Shows a hinted move: a blue arrow for sighted players and, only for screen readers, the move
 * in words (like lichess and chess.com). Shared by the demo and the Play screen.
 *
 * @param {{ setAutoShapes: (shapes: import('@lichess-org/chessground/draw').DrawShape[]) => void,
 *   state: { pieces: Map<string, { role: string }> } }} ground - The Chessground board.
 * @param {{ say: (text: string) => void }} announcer - The live region from announcer.js.
 * @param {string} uci - The hinted move, e.g. "g1f3".
 */
export function showHintMove(ground, announcer, uci) {
  ground.setAutoShapes([hintArrow(uci)]);
  const move = parseUci(uci);
  announcer.say(hintMessage(ground.state.pieces.get(move.from)?.role ?? 'piece', move));
}
