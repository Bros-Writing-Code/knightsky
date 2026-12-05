// @ts-check
/**
 * material.js — the material difference beside each player, like lichess (#137). Shared by
 * every board page: give it the engine's game state after each move.
 *
 * It shows the pieces each side has more of than the other, plus "+N" for the side ahead. It
 * never works out captures as "starting set minus pieces on the board", which is wrong after
 * a promotion; the engine's materialCount() stays right then.
 */
import { materialCount } from '../../engine/index.js';

/** @typedef {import('../../engine/types.js').GameState} GameState */
/** @typedef {'white' | 'black'} ColorName */
/** @typedef {{ pieces: string, plus: number }} MaterialSide */

/** Most valuable first, as lichess shows them. */
const ORDER = /** @type {const} */ (['q', 'r', 'b', 'n', 'p']);
/** Solid glyphs, so the icons look the same for both sides. */
const GLYPHS = { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

/**
 * What to show beside each player: the pieces they have more of (as glyphs, most valuable
 * first) and their lead in points, 0 for the side that isn't ahead.
 *
 * @param {GameState} state
 * @returns {Record<ColorName, MaterialSide>}
 */
export function materialSummary(state) {
  const { ahead, difference } = materialCount(state);
  /** @param {Record<string, number>} extra */
  const glyphs = (extra) => ORDER.map((piece) => GLYPHS[piece].repeat(extra[piece])).join('');
  return {
    white: { pieces: glyphs(ahead.white), plus: Math.max(difference, 0) },
    black: { pieces: glyphs(ahead.black), plus: Math.max(-difference, 0) },
  };
}

/**
 * Shows one side's material in an element, e.g. "♛♟ +7", or nothing when level.
 *
 * @param {HTMLElement} element
 * @param {MaterialSide} side
 */
export function renderMaterial(element, { pieces, plus }) {
  element.textContent = plus > 0 ? `${pieces} +${plus}` : pieces;
  if (plus > 0) {
    element.setAttribute('aria-label', `Up ${plus} in material`);
  } else {
    element.removeAttribute('aria-label');
  }
}
