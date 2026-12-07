// @ts-check
/**
 * colors.js — the two sides' names, in one place (#195). The engine says 'w' and 'b'; the app,
 * Chessground and the AT Protocol records say 'white' and 'black'. Outside both src/app and
 * src/atproto, so either can import it without depending on the other.
 */

/** @typedef {'white' | 'black'} ColorName */

/** The engine's side letters as names. */
export const COLOR_NAMES = Object.freeze(/** @type {const} */ ({ w: 'white', b: 'black' }));

/**
 * @param {ColorName} color
 * @returns {ColorName} The other side.
 */
export function opposite(color) {
  return color === 'white' ? 'black' : 'white';
}
