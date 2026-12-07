// @ts-check
/**
 * openings.js — names the opening a game is in, like lichess ("C50 Italian Game"). QoL 7 of #95.
 *
 * The opening book comes from lichess-org/chess-openings (CC0-1.0). scripts/build-openings.js
 * turns its TSV files into src/engine/data/openings.json, keyed by position, so a transposition
 * (the same position from a different move order) gets the same name. The book is passed in, so
 * this stays a pure function and pages can load the JSON lazily with loadOpeningBook().
 */
import { createGame } from './game.js';
import { applyMove } from './gameState.js';
import { GameStatetoFEN } from './notation.js';
import { pgnMoves } from './pgn.js';

/** @typedef {import('./types.js').GameState} GameState */
/** @typedef {{ eco: string, name: string }} Opening */
/**
 * @typedef {Object} OpeningBook
 * @property {number} maxPlies - The longest line in the book, so a search can stop after it.
 * @property {Record<string, [string, string]>} positions - positionKey → [eco, name]
 */

/**
 * The part of the FEN that decides the opening: piece placement, side to move and castling
 * rights. Move counters are left out, and so is the en-passant square, which some move orders
 * set and others don't.
 *
 * @param {GameState} state
 * @returns {string} e.g. "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq"
 */
export function positionKey(state) {
  return GameStatetoFEN(state).split(' ').slice(0, 3).join(' ');
}

/**
 * The opening a game is in: the book name of the latest position that is in the book, so the
 * name stays once the game leaves book.
 *
 * @param {string} pgn - The game so far, e.g. "1. e4 e5 2. Nf3 Nc6 3. Bc4".
 * @param {OpeningBook} book
 * @returns {Opening | null} null before any book position, or for an invalid PGN.
 * @example detectOpening('1. e4 e5 2. Nf3 Nc6 3. Bc4', book) // { eco: 'C50', name: 'Italian Game' }
 */
export function detectOpening(pgn, book) {
  const moves = pgnMoves(pgn);
  return moves.ok ? openingAfterMoves(moves.value, book) : null;
}

/**
 * The same as detectOpening(), for a game kept as UCI moves (as the bot page keeps it).
 *
 * @param {string[]} ucis - e.g. ['e2e4', 'e7e5', 'g1f3']
 * @param {OpeningBook} book
 * @returns {Opening | null} null before any book position, or at the first illegal move's
 *   position if one is illegal (the opening found so far).
 */
export function openingAfterMoves(ucis, book) {
  let state = createGame();
  /** @type {Opening | null} */
  let found = null;
  const plies = Math.min(ucis.length, book.maxPlies);
  for (let i = 0; i < plies; i++) {
    const next = applyMove(state, ucis[i]);
    if (!next.ok) {
      return found;
    }
    state = next.value;
    const entry = book.positions[positionKey(state)];
    if (entry) {
      found = { eco: entry[0], name: entry[1] };
    }
  }
  return found;
}

/**
 * Loads the opening book on demand, so it isn't part of the first page load.
 *
 * @returns {Promise<OpeningBook>}
 */
export async function loadOpeningBook() {
  const module = await import('./data/openings.json');
  return /** @type {OpeningBook} */ (/** @type {unknown} */ (module.default));
}
