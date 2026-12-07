// @ts-check
/**
 * uci.js — reads a UCI move such as "e7e8q" into its squares and promotion piece (#195), in one
 * place for the bot's moves, hints and the game adapter. Shared by every board page.
 */

/** @typedef {import('@lichess-org/chessground/types').Key} Key */
/** @typedef {'q' | 'r' | 'b' | 'n'} PromotionPiece */

const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn]?)$/;

/**
 * @param {string} uci - e.g. "g1f3" or "e7e8q"
 * @returns {{ from: Key, to: Key, promotion: PromotionPiece | '' }}
 * @throws {Error} If it isn't a UCI move.
 */
export function parseUci(uci) {
  const match = UCI.exec(uci);
  if (!match) {
    throw new Error(`Invalid UCI move: ${uci}`);
  }
  const [, from, to, promotion] = match;
  return {
    from: /** @type {Key} */ (from),
    to: /** @type {Key} */ (to),
    promotion: /** @type {PromotionPiece | ''} */ (promotion),
  };
}
