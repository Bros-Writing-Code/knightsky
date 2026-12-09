// @ts-check
import { createGame, fromSAN, legalMoves } from '../../engine/index.js';

/**
 * Reads a move typed on the keyboard (#80): SAN such as `e4`, `Nf3`, `O-O` or `e8=Q`, or UCI
 * such as `e2e4` or `e7e8q`, checked against the legal moves of the position.
 *
 * @param {string} fen - The position to move in.
 * @param {string} text - What was typed.
 * @returns {{ ok: true, from: string, to: string, promotion: string } | { ok: false, message: string }}
 *   promotion: the piece typed for a promotion (`q`, `r`, `b` or `n`), or '' to ask for it.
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
      ? { ok: true, from: match.slice(0, 2), to: match.slice(2, 4), promotion: uci.slice(4) }
      : { ok: false, message: `${typed} is not a legal move here.` };
  }
  const san = typed.replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
  // A promotion typed without a piece (e.g. gxh1): find the move, and let the picker ask.
  const result = fromSAN(state, san).ok ? fromSAN(state, san) : fromSAN(state, `${san}=Q`);
  // Only a piece the player typed (e8=Q, e8Q) counts; without one the picker asks (#266 review).
  const typedPiece = /[1-8]=?[QRBN][+#]?$/i.test(typed);
  return result.ok && legal.includes(result.value)
    ? {
        ok: true,
        from: result.value.slice(0, 2),
        to: result.value.slice(2, 4),
        promotion: typedPiece ? result.value.slice(4) : '',
      }
    : { ok: false, message: `${typed} is not a legal move here.` };
}

/**
 * Why a typed move can't be played yet (#80), or '' when it can. The box keeps what was typed
 * in that case, so nothing disappears without being played (#266 review).
 *
 * @param {{ started: boolean, thinking?: boolean, myTurn: boolean }} game
 * @returns {string}
 */
export function typedMoveBlocked({ started, thinking = false, myTurn }) {
  if (!started) {
    return 'Start or choose a game first.';
  }
  if (thinking) {
    return "Wait for the computer's move.";
  }
  return myTurn ? '' : 'Wait for your turn.';
}
