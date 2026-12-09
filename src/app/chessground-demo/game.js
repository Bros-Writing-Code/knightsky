// @ts-check
import {
  createGame as createEngineGame,
  applyMove,
  legalMoves as engineLegalMoves,
  isInCheck,
  whyNoMoves as engineWhyNoMoves,
  toSAN,
  formatPGN,
  GameStatetoFEN,
  moveToUCI,
  replayPGN,
} from '../../engine/index.js';
import { COLOR_NAMES } from '../../shared/colors.js';
import { parseUci } from '../board/uci.js';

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
/** @typedef {Record<ColorName, number>} ClockTimes */

const DEFAULT_PROMOTION = 'q';

/** @typedef {{ white: string, black: string, date?: Date }} PgnPlayers */

/**
 * The Seven Tag Roster that starts a PGN file (#193). No FEN/SetUp tags: games always start
 * from the standard position.
 *
 * @param {PgnPlayers} players - Names as shown for each side; `date` defaults to today.
 * @param {string} result
 * @returns {string}
 */
function pgnTags({ white, black, date = new Date() }, result) {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('.');
  const tags = { Event: 'Casual game', Site: 'KnightSky', Date: day, Round: '-' };
  return Object.entries({ ...tags, White: white, Black: black, Result: result })
    .map(([name, value]) => `[${name} "${value.replace(/["\\]/g, '\\$&')}"]`)
    .join('\n');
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
 * A promotion written without its piece ("a7a8") becomes a queen; any other move is unchanged.
 *
 * @param {GameState} state
 * @param {string} uci
 * @returns {string}
 */
function withDefaultPromotion(state, uci) {
  const queen = uci + DEFAULT_PROMOTION;
  return uci.length === 4 && engineLegalMoves(state).includes(queen) ? queen : uci;
}

/**
 * @param {string} uci
 * @returns {[string, string]} The move's origin and target squares.
 */
function squaresOf(uci) {
  const { from, to } = parseUci(uci);
  return [from, to];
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
    const { from, to } = parseUci(uci);
    const tos = targets.get(from) ?? [];
    if (!tos.includes(to)) {
      tos.push(to);
    }
    targets.set(from, tos);
  }
  return targets;
}

/**
 * @param {{ state: GameState, uci: string }[]} history - The state before each move, and the move.
 * @param {string} result
 * @param {PgnPlayers} [players]
 * @returns {string} The tags (when `players` is given), then the moves and the result.
 */
function pgnText(history, result, players) {
  const sans = history.map(({ state, uci }) => toSAN(state, uci));
  const moves = [formatPGN(sans), result].filter(Boolean).join(' ');
  return players ? `${pgnTags(players, result)}\n\n${moves}` : moves;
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
 * Rebuilds a game from PGN text, such as an online game's agreed history. It replays the moves
 * one by one, so the game has the same history as one played here: captured pieces, the PGN and
 * the move list all work (#193).
 *
 * @param {string} pgn - e.g. "1. e4 e5"; "" for no moves.
 * @throws {Error} If the PGN does not replay.
 */
export function loadGame(pgn) {
  const replayed = replayPGN(pgn);
  if (!replayed.ok) {
    throw new Error(replayed.error);
  }
  const game = createGame();
  for (const move of replayed.value.moveHistory) {
    game.move(moveToUCI(move));
  }
  return game;
}

/**
 * @param {GameState} state - The position to start from; undo (#138) can go back to it.
 */
function wrap(state) {
  /** Earlier states, one per move played, with the move and both clocks before it (#138, #194). */
  /** @type {{ state: GameState, uci: string, clocks?: ClockTimes }[]} */
  const history = [];
  /** @returns {ColorName} */
  const turn = () => COLOR_NAMES[state.currentTurn];

  return {
    /**
     * @returns {string} The current position as a FEN string.
     */
    fen() {
      return GameStatetoFEN(state);
    },

    turn,

    /**
     * @param {string} from - Origin square, such as `a7`.
     * @param {string} to - Target square, such as `a8`.
     * @returns {boolean} Whether moving from `from` to `to` is a legal promotion.
     */
    isPromotion(from, to) {
      return engineLegalMoves(state).includes(from + to + DEFAULT_PROMOTION);
    },

    /** @returns {[string, string] | undefined} The last move's squares, for highlighting. */
    lastMove() {
      const last = state.moveHistory.at(-1);
      const uci = last && moveToUCI(last);
      return uci ? squaresOf(uci) : undefined;
    },

    legalMoves() {
      return targetsByOrigin(engineLegalMoves(state));
    },

    /**
     * Plays a move. A promotion with no piece letter becomes a queen.
     * The game is unchanged when the move is illegal.
     *
     * @param {string} uci - A move such as `e2e4` or `a7b8q`.
     * @param {ClockTimes} [clocks] - Both clocks before the move, for clocksBefore() after undo.
     * @returns {MoveResult}
     */
    move(uci, clocks) {
      const toPlay = withDefaultPromotion(state, uci);
      const result = applyMove(state, toPlay);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      history.push({ state, uci: toPlay, clocks });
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
     * Both clocks as they were before the last `plies` moves, i.e. the times undo(plies) goes
     * back to (#194). Ask before undoing.
     *
     * @param {number} plies
     * @returns {ClockTimes | undefined} undefined if that move was played without clock times.
     */
    clocksBefore(plies) {
      return history.at(-plies)?.clocks;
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
     * The game as PGN, for Copy PGN (QoL 10 of #95): the Seven Tag Roster when `players` is
     * given (#193), then the moves and the result, e.g. "1. e4 e5 2. Nf3 1-0".
     *
     * @param {string} [result] - "1-0", "0-1", "1/2-1/2" or "*" to end with.
     * @param {PgnPlayers} [players]
     * @returns {string}
     */
    pgn(result = '*', players) {
      return pgnText(history, result, players);
    },

    /**
     * Every state of the game, from the start to now, for the captured pieces (#137).
     * @returns {import('../../engine/types.js').GameState[]}
     */
    states() {
      return [...history.map((entry) => entry.state), state];
    },

    /** @returns {string | undefined} The last move in SAN, e.g. "Nxf7+", for its sound (#195). */
    lastSan() {
      const last = history.at(-1);
      return last && toSAN(last.state, last.uci);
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
