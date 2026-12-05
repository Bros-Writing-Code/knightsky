// @ts-check
/**
 * material.js — the material beside each player (#137). Shared by every board page.
 *
 * capturedSummary() shows every piece each side has captured, like chess.com, plus "+N" for
 * the side ahead; materialSummary() shows only the difference, like lichess. Neither works out
 * captures as "starting set minus pieces on the board", which is wrong after a promotion:
 * captures come from the moves themselves, and the lead from the engine's materialCount().
 */
import { materialCount } from '../../engine/index.js';

/** @typedef {import('../../engine/types.js').GameState} GameState */
/** @typedef {'white' | 'black'} ColorName */
/** @typedef {{ pieces: string, plus: number }} MaterialSide */

/** Most valuable first, as lichess shows them. */
const ORDER = /** @type {const} */ (['q', 'r', 'b', 'n', 'p']);
/** Solid glyphs, so the icons look the same for both sides. */
const GLYPHS = { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
/** Captured pieces in their own colors: White's pieces drawn hollow, Black's solid. */
const CAPTURED_GLYPHS = {
  white: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  black: GLYPHS,
};
const COLOR_NAMES = /** @type {const} */ ({ w: 'white', b: 'black' });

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
 * What to show beside each player: the pieces they captured (most valuable first, in the
 * captured side's colors) and their lead in points, 0 for the side that isn't ahead. A capture
 * is found by comparing the opponent's pieces before and after each move, so a promotion
 * (which only changes the mover's own pieces) never counts as one.
 *
 * @param {GameState[]} states - The game from its first position to the current one.
 * @returns {Record<ColorName, MaterialSide>}
 */
export function capturedSummary(states) {
  /** @type {Record<ColorName, Record<string, number>>} */
  const taken = { white: emptyCounts(), black: emptyCounts() };
  for (let i = 1; i < states.length; i++) {
    const mover = COLOR_NAMES[states[i - 1].currentTurn];
    const opponent = mover === 'white' ? 'black' : 'white';
    const before = materialCount(states[i - 1])[opponent];
    const after = materialCount(states[i])[opponent];
    for (const piece of ORDER) {
      taken[mover][piece] += Math.max(before[piece] - after[piece], 0);
    }
  }
  const { difference } = materialCount(states[states.length - 1]);
  /** @param {ColorName} capturedColor  @param {Record<string, number>} counts */
  const glyphs = (capturedColor, counts) =>
    ORDER.map((piece) => CAPTURED_GLYPHS[capturedColor][piece].repeat(counts[piece])).join('');
  return {
    white: { pieces: glyphs('black', taken.white), plus: Math.max(difference, 0) },
    black: { pieces: glyphs('white', taken.black), plus: Math.max(-difference, 0) },
  };
}

function emptyCounts() {
  return { q: 0, r: 0, b: 0, n: 0, p: 0 };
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
