// @ts-check
import {
  createGame as createEngineGame,
  applyMove,
  legalMoves as engineLegalMoves,
  isInCheck,
  whyNoMoves as engineWhyNoMoves,
  toSAN,
  GameStatetoFEN,
  moveToUCI,
  replayPGN,
} from '../../engine/index.js';

/** @typedef {import('../../engine/types.js').Result<string>} MoveResult */
/** @typedef {import('../../engine/types.js').GameStatus} GameStatus */
/** @typedef {import('../../engine/types.js').DrawReason} DrawReason */
/** @typedef {import('../../engine/types.js').GameState} GameState */

/**
 * @typedef {Object} Status
 * @property {GameStatus} status
 * @property {ColorName | null} winner
 * @property {DrawReason | null} drawReason
 * @property {boolean} inCheck
 */

/** @typedef {import('./clock.js').ColorName} ColorName */

/** @type {Record<'w' | 'b', ColorName>} */
const COLOR_NAMES = { w: 'white', b: 'black' };
const DEFAULT_PROMOTION = 'q';

/**
 * @param {string[]} sans - Moves in SAN, from the starting position.
 * @param {string} result
 * @returns {string} e.g. "1. e4 e5 2. Nf3 1-0"
 */
function formatMovetext(sans, result) {
  const moves = sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san));
  return [...moves, result].join(' ');
}

/**
 * @param {import('../../engine/types.js').GameState} state
 * @returns {Status} Whether the game is over, and why.
 */
function statusOf(state) {
  return {
    status: state.status,
    winner: state.winner ? COLOR_NAMES[state.winner] : null,
    drawReason: state.drawReason,
    inCheck: isInCheck(state),
  };
}

/**
 * @param {string} square - e.g. "e2"
 * @returns {{ row: number, col: number }} The engine's square, with row 0 = rank 8.
 */
function engineSquare(square) {
  return { row: 8 - Number(square[1]), col: square.charCodeAt(0) - 'a'.charCodeAt(0) };
}

/**
 * Groups UCI moves by origin square, as Chessground's `dests` wants them.
 *
 * @param {string[]} ucis
 * @returns {Map<string, string[]>} Target squares for each origin square.
 */
function targetsByOrigin(ucis) {
  /** @type {Map<string, string[]>} */
  const targets = new Map();
  for (const uci of ucis) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const tos = targets.get(from) ?? [];
    if (!tos.includes(to)) {
      tos.push(to);
    }
    targets.set(from, tos);
  }
  return targets;
}

/**
 * Creates a game that wraps the engine's game state.
 * The state is kept so threefold repetition can see earlier positions.
 *
 * @param {string} [startFen] - Starting position. Defaults to the normal start.
 */
export function createGame(startFen) {
  return wrap(createEngineGame(startFen));
}

/**
 * Rebuilds a game from PGN text, such as an online game's agreed history.
 *
 * @param {string} pgn - e.g. "1. e4 e5"; "" for no moves.
 * @throws {Error} If the PGN does not replay.
 */
export function loadGame(pgn) {
  const replayed = replayPGN(pgn);
  if (!replayed.ok) {
    throw new Error(replayed.error);
  }
  return wrap(replayed.value);
}

/**
 * @param {GameState} state - The position to start from. Undo (#138) can only go back to it: a game
 *   loaded from PGN has no earlier states to return to.
 */
function wrap(state) {
  /** Earlier states, one per move played, with the move that left each one (for undo, #138). */
  /** @type {{ state: GameState, uci: string }[]} */
  const history = [];
  /** @returns {ColorName} */
  function turn() {
    return COLOR_NAMES[state.currentTurn];
  }

  /**
   * @param {string} from - Origin square, such as `a7`.
   * @param {string} to - Target square, such as `a8`.
   * @returns {boolean} Whether moving from `from` to `to` is a legal promotion.
   */
  function isPromotion(from, to) {
    return engineLegalMoves(state).includes(from + to + DEFAULT_PROMOTION);
  }

  return {
    /**
     * @returns {string} The current position as a FEN string.
     */
    fen() {
      return GameStatetoFEN(state);
    },

    turn,

    isPromotion,

    /**
     * @returns {import('../../engine/types.js').GameState} The engine's state, for shared board
     *   features such as the material difference. States are never modified, so this is a snapshot.
     */
    state() {
      return state;
    },

    /** @returns {[string, string] | undefined} The last move's squares, for highlighting. */
    lastMove() {
      const last = state.moveHistory.at(-1);
      const uci = last && moveToUCI(last);
      return uci ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined;
    },

    legalMoves() {
      return targetsByOrigin(engineLegalMoves(state));
    },

    /**
     * Plays a move. A promotion with no piece letter becomes a queen.
     * The game is unchanged when the move is illegal.
     *
     * @param {string} uci - A move such as `e2e4` or `a7b8q`.
     * @returns {MoveResult}
     */
    move(uci) {
      const toPlay =
        uci.length === 4 && isPromotion(uci.slice(0, 2), uci.slice(2, 4))
          ? uci + DEFAULT_PROMOTION
          : uci;
      const result = applyMove(state, toPlay);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      history.push({ state, uci: toPlay });
      state = result.value;
      return { ok: true, value: GameStatetoFEN(state) };
    },

    /**
     * Takes back the last `plies` moves (#138). Engine states are never modified, so each
     * earlier state is an exact snapshot, including what threefold repetition has seen.
     *
     * @param {number} [plies] - How many moves to take back. Defaults to 1.
     * @returns {boolean} Whether that many moves had been played (nothing changes if not).
     */
    undo(plies = 1) {
      if (plies < 1 || plies > history.length) {
        return false;
      }
      state = history.splice(history.length - plies)[0].state;
      return true;
    },

    /**
     * Why the piece on a square can't move, for the board to explain (QoL 8 of #95).
     * @param {string} square - e.g. "d2"
     * @returns {'check' | 'pinned' | null}
     */
    whyNoMoves(square) {
      return engineWhyNoMoves(state, engineSquare(square));
    },

    /**
     * The game as PGN movetext, e.g. "1. e4 e5 2. Nf3 1-0", for Copy PGN (QoL 10 of #95).
     * @param {string} [result] - "1-0", "0-1", "1/2-1/2" or "*" to end with.
     * @returns {string}
     */
    pgn(result = '*') {
      const sans = history.map(({ state: before, uci }) => toSAN(before, uci));
      return formatMovetext(sans, result);
    },

    /** @returns {string[]} Every move in the game so far, in UCI, including moves loaded from PGN. */
    moves() {
      return state.moveHistory.map(moveToUCI);
    },

    /** @returns {Status} Whether the game is over, and why. */
    status() {
      return statusOf(state);
    },
  };
}
