// @ts-check
/**
 * gameEnd.js — one description of how a game ended (#194), used by both the status line and the
 * game-over panel (QoL 10 of #95), so they always agree.
 */

/** @typedef {import('./clock.js').ColorName} ColorName */
/** @typedef {import('./game.js').Status} Status */
/** @typedef {import('../../engine/types.js').DrawReason} DrawReason */
/** @typedef {{ winner: ColorName | null, result: string, reason: string }} GameEnd */

/** @type {Record<ColorName, string>} */
const COLOR_LABELS = { white: 'White', black: 'Black' };
/** @type {Record<ColorName, ColorName>} */
const OPPONENTS = { white: 'black', black: 'white' };
/** @type {Record<DrawReason, string>} */
const DRAW_REASONS = {
  stalemate: 'by stalemate',
  'threefold-repetition': 'by threefold repetition',
  'fivefold-repetition': 'by fivefold repetition',
  'fifty-move-rule': 'by the fifty-move rule',
  'seventy-five-move-rule': 'by the seventy-five-move rule',
  'insufficient-material': 'by insufficient material',
  agreement: 'by agreement',
};

/**
 * @param {ColorName} winner
 * @param {string} reason
 * @returns {GameEnd}
 */
function win(winner, reason) {
  return { winner, result: `${COLOR_LABELS[winner]} wins`, reason };
}

/**
 * How the game ended, or null while it is still going.
 *
 * @param {{ timeLoser: ColorName | null, resignedColor: ColorName | null, status: Status }} game
 * @returns {GameEnd | null} e.g. `{ winner: 'white', result: 'White wins', reason: 'on time' }`
 */
export function describeEnd({ timeLoser, resignedColor, status }) {
  if (timeLoser) {
    return win(OPPONENTS[timeLoser], 'on time');
  }
  if (resignedColor) {
    return win(OPPONENTS[resignedColor], 'by resignation');
  }
  if (status.winner) {
    return win(status.winner, 'by checkmate');
  }
  if (status.status === 'active') {
    return null;
  }
  return {
    winner: null,
    result: 'Draw',
    reason: status.drawReason ? DRAW_REASONS[status.drawReason] : '',
  };
}

/**
 * The status line under the board for a local game.
 *
 * @param {GameEnd | null} end - From describeEnd().
 * @param {ColorName} turn
 * @param {Status} status
 * @returns {string} e.g. "Checkmate. White wins.", "Draw by stalemate." or "Black to move, in check"
 */
export function statusLine(end, turn, status) {
  if (!end) {
    const text = `${COLOR_LABELS[turn]} to move`;
    return status.inCheck ? `${text}, in check` : text;
  }
  if (end.reason === 'by checkmate') {
    return `Checkmate. ${end.result}.`;
  }
  return `${end.result} ${end.reason}`.trim() + '.';
}
