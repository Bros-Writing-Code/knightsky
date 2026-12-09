// @ts-check
import { createGame, fromSAN, legalMoves } from '../../engine/index.js';

/**
 * Reads a move typed on the keyboard (#80): SAN such as `e4`, `Nf3`, `O-O` or `e8=Q`, or UCI
 * such as `e2e4` or `e7e8q`, checked against the legal moves of the position.
 *
 * @param {string} fen - The position to move in.
 * @param {string} text - What was typed.
 * @returns {{ ok: true, from: string, to: string } | { ok: false, message: string }}
 */
export function parseTypedMove(fen, text) {
  const typed = text.trim();
  if (!typed) {
    return { ok: false, message: 'Type a move, such as e4 or Nf3.' };
  }
  const state = createGame(fen);
  const legal = legalMoves(state);
  const uci = typed.toLowerCase();
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
    const match = legal.find((move) => move === uci || move.startsWith(uci));
    return match
      ? { ok: true, from: match.slice(0, 2), to: match.slice(2, 4) }
      : { ok: false, message: `${typed} is not a legal move here.` };
  }
  const result = fromSAN(state, typed.replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O'));
  return result.ok && legal.includes(result.value)
    ? { ok: true, from: result.value.slice(0, 2), to: result.value.slice(2, 4) }
    : { ok: false, message: `${typed} is not a legal move here.` };
}
