// @ts-check
/**
 * material.js — the material beside each player (#137). Shared by every board page.
 *
 * capturedSummary() shows every piece each side has captured, like chess.com, plus "+N" for
 * the side ahead. It doesn't work out captures as "starting set minus pieces on the board",
 * which is wrong after a promotion: captures come from the moves themselves, and the lead from
 * the engine's materialCount().
 */
import { materialCount } from '../../engine/index.js';
import { COLOR_NAMES, opposite } from '../../shared/colors.js';
import { materialMessage } from './announcer.js';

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
  const counts = states.map(materialCount); // once per state (#195)
  for (let i = 1; i < states.length; i++) {
    const mover = COLOR_NAMES[states[i - 1].currentTurn];
    const opponent = opposite(mover);
    const before = counts[i - 1][opponent];
    const after = counts[i][opponent];
    for (const piece of ORDER) {
      taken[mover][piece] += Math.max(before[piece] - after[piece], 0);
    }
  }
  const { difference } = counts[counts.length - 1];
  /** @param {ColorName} capturedColor  @param {Record<string, number>} counts */
  const glyphs = (capturedColor, counts) =>
    ORDER.map((piece) => CAPTURED_GLYPHS[capturedColor][piece].repeat(counts[piece])).join('');
  return {
    white: { pieces: glyphs('black', taken.white), plus: Math.max(difference, 0) },
    black: { pieces: glyphs('white', taken.black), plus: Math.max(-difference, 0) },
  };
}

/** Each captured-piece glyph, hollow or solid, back to its letter. */
const GLYPH_LETTERS = new Map(
  Object.values(CAPTURED_GLYPHS).flatMap((glyphs) =>
    Object.entries(glyphs).map(([letter, glyph]) => [glyph, letter]),
  ),
);

function emptyCounts() {
  return { q: 0, r: 0, b: 0, n: 0, p: 0 };
}

/**
 * Shows one side's material in an element, e.g. "♛♟ +7"; the captured pieces still show when
 * material is level. Screen readers skip the glyphs and read the same thing in words, e.g.
 * "Captured: queen, pawn. Up 7." (#196).
 *
 * @param {Pick<HTMLElement, 'replaceChildren'>} element
 * @param {MaterialSide} side
 */
export function renderMaterial(element, { pieces, plus }) {
  const icons = document.createElement('span');
  icons.setAttribute('aria-hidden', 'true');
  icons.textContent = plus > 0 ? `${pieces} +${plus}` : pieces;
  const words = document.createElement('span');
  words.className = 'visually-hidden';
  const captured = [...pieces].map((glyph) => /** @type {string} */ (GLYPH_LETTERS.get(glyph)));
  words.textContent = materialMessage({ captured, plus });
  element.replaceChildren(icons, words);
}
