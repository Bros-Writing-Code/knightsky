// @ts-check
/**
 * respond.js — decides what to do when the opponent's game record changes (#116, #118). Pass
 * both records from the game watcher's `opponentUpdated` change; it checks the opponent's
 * record with the engine and returns one decision for the UI to carry out. It writes nothing:
 * the caller uses updateGame(), reject() or the board. The opponent's record is untrusted, so
 * every claim is checked: the move against the engine, the FEN against the replayed game, an
 * agreement against my standing offer, an ending against the board where it can be, and a
 * timeout against the clocks (#178). A resignation is accepted with or without a new move.
 */
import { GameStatetoFEN, nextMove, replayPGN } from '../engine/index.js';
import { CLOCK_TOLERANCE_MS, clockState } from './clock.js';
import { drawState, endFieldsFromOpponent, gameEndFields } from './records.js';

/**
 * @typedef {import('./pds.js').FetchedRecord} FetchedRecord
 * @typedef {import('./records.js').RejectReason} RejectReason
 * @typedef {import('./records.js').GameEndFields} GameEndFields
 * @typedef {import('../engine/types.js').GameState} GameState
 * @typedef {(
 *   | { type: 'none' }
 *   | { type: 'move', uci: string, san: string, pgn: string, state: GameState, drawOffered: boolean, end: GameEndFields | null }
 *   | { type: 'drawOffered' }
 *   | { type: 'end', fields: GameEndFields }
 *   | { type: 'reject', reason: RejectReason, message: string }
 * )} Response
 *   - 'move': a valid new opponent move. Show it; `drawOffered` is true if they offered a draw
 *     with it; `end` is set if it ended the game (write it with updateGame()).
 *   - 'drawOffered': no new move, but their draw offer stands; show "Accept draw".
 *   - 'end': the game ended without a new move (resignation, accepted draw, timeout); write `fields`
 *     to my record with updateGame().
 *   - 'reject': the record is invalid; call reject(opponentRecord, reason, message).
 */

/** Rejections for nextMove error codes. */
const REJECT_FOR = /** @type {const} */ ({
  CHANGED_MOVE: 'badPrev',
  TOO_MANY_MOVES: 'badPrev',
  INVALID_PGN: 'illegalMove',
  GAME_OVER: 'illegalMove',
});

/**
 * Endings the board alone decides, so a claim of one is checked by replaying the game. A timeout is
 * checked against the clocks; any other termination (one added to the Lexicon later) is left to
 * the caller.
 */
const BOARD_TERMINATIONS = [
  'checkmate',
  'stalemate',
  'insufficientMaterial',
  'threefoldRepetition',
  'fivefoldRepetition',
  'fiftyMoveRule',
  'seventyFiveMoveRule',
];

/**
 * What to do after the opponent's record changed.
 *
 * @param {FetchedRecord} myRecord my record for the game (its `pgn` is the game as I last had it)
 * @param {FetchedRecord | null} opponentRecord their record, or null if they haven't one yet
 * @param {number} [now] milliseconds since the epoch, to check a timeout claim (#178)
 * @returns {Response}
 */
export function respondToOpponent(myRecord, opponentRecord, now = Date.now()) {
  const mine = myRecord.value;
  const theirs = opponentRecord?.value;
  if (!theirs || mine.status === 'ended') {
    return { type: 'none' };
  }
  if (theirs.status === 'ended' && !hasEndFields(theirs)) {
    // The Lexicon can't require these, so a record from another client may lack them.
    return reject('illegalMove', 'An ended game needs a termination and a result');
  }
  const update = nextMove(mine.pgn ?? '', theirs.pgn ?? '');
  if (!update.ok) {
    if (update.code === 'NO_NEW_MOVE' || (update.code === 'GAME_OVER' && sameGame(mine, theirs))) {
      // GAME_OVER with the same moves: my last move ended the game (e.g. I mated them) and their
      // record now confirms it.
      return noNewMove(mine, theirs, now);
    }
    // GAME_OVER: my last move ended the game but my record doesn't say so yet (another client).
    const waiting = update.code === 'CHANGED_MOVE' || update.code === 'GAME_OVER';
    if (waiting && isWaitingForReply(mine, theirs)) {
      return { type: 'none' };
    }
    if (update.code === 'INVALID_PREVIOUS') {
      throw new Error(`My own record has an invalid PGN: ${update.error}`);
    }
    return reject(REJECT_FOR[update.code], update.error);
  }
  const { uci, san, color, state } = update.value;
  if (color === mine.color[0]) {
    return reject('wrongTurn', `${san} was played for my side`);
  }
  if (theirs.fen !== GameStatetoFEN(state)) {
    return reject('badFEN', 'The FEN does not match the game after their move');
  }
  const end = endWithMove(mine, theirs, state, now);
  if (end && 'type' in end) {
    return end;
  }
  if (theirs.status === 'ended' && !sameEnd(endFieldsFromOpponent(theirs), end)) {
    return reject('illegalMove', 'The game end they claim does not match the board');
  }
  return {
    type: 'move',
    uci,
    san,
    pgn: theirs.pgn,
    state,
    drawOffered: theirs.status === 'drawOffered',
    end,
  };
}

/**
 * How their new move ends the game, if it does: on the board, or with an end they claim that the
 * board can't show. That is a timeout (#178): they claim I ran out of time after their move. Or a
 * resignation: they moved and then resigned before I replied, so the resignation comes with a
 * move my record doesn't have yet. Like a resignation with no new move, it needs no board check.
 *
 * @param {Record<string, any>} mine
 * @param {Record<string, any>} theirs
 * @param {GameState} state the game after their move
 * @param {number} now
 * @returns {GameEndFields | Response | null} my end fields, a reject response, or null
 */
function endWithMove(mine, theirs, state, now) {
  const board = gameEndFields(state, mine.color);
  if (board || theirs.status !== 'ended') {
    return board;
  }
  if (theirs.termination === 'timeout') {
    return timeoutEnd(mine, theirs, now);
  }
  if (theirs.termination === 'resignation') {
    return theirs.result === 'loss'
      ? /** @type {GameEndFields} */ (endFieldsFromOpponent(theirs))
      : reject('illegalMove', 'A resignation must be a loss for the player who resigns');
  }
  return null;
}

/**
 * Whether their record is one move behind mine: they haven't answered my latest move yet, which is
 * normal while waiting (e.g. after a reload). My move declined any draw offer in it. An end claim
 * must include my latest move, so an ended record that leaves it out is still rejected.
 *
 * @param {Record<string, any>} mine
 * @param {Record<string, any>} theirs
 * @returns {boolean}
 */
function isWaitingForReply(mine, theirs) {
  return theirs.status !== 'ended' && nextMove(theirs.pgn ?? '', mine.pgn ?? '').ok;
}

/**
 * The response when their record has the same moves as mine: a draw offer, an accepted draw,
 * a resignation, a timeout, or nothing new.
 *
 * @param {Record<string, any>} mine
 * @param {Record<string, any>} theirs
 * @param {number} now
 * @returns {Response}
 */
function noNewMove(mine, theirs, now) {
  if (theirs.status === 'drawOffered') {
    return drawState(mine, theirs) === 'theyOffered' ? { type: 'drawOffered' } : { type: 'none' };
  }
  if (theirs.status !== 'ended') {
    return { type: 'none' };
  }
  const fields = endFieldsFromOpponent(theirs);
  if (theirs.termination === 'agreement') {
    return drawState(mine, theirs) === 'agreed'
      ? { type: 'end', fields: /** @type {GameEndFields} */ (fields) }
      : reject('noDrawOffer', 'They claim a draw agreement, but I made no standing offer');
  }
  if (theirs.termination === 'resignation') {
    return theirs.result === 'loss'
      ? { type: 'end', fields: /** @type {GameEndFields} */ (fields) }
      : reject('illegalMove', 'A resignation must be a loss for the player who resigns');
  }
  if (theirs.termination === 'timeout') {
    const timeout = timeoutEnd(mine, theirs, now);
    return 'type' in timeout ? timeout : { type: 'end', fields: timeout };
  }
  // Checkmate or a draw rule must be visible on the board after the last move.
  const replay = replayPGN(theirs.pgn ?? '');
  const board = replay.ok ? gameEndFields(replay.value, mine.color) : null;
  if (board && sameEnd(fields, board)) {
    return { type: 'end', fields: board };
  }
  // Other endings (e.g. one added to the Lexicon later) are left to the caller.
  return board === null && !BOARD_TERMINATIONS.includes(theirs.termination)
    ? { type: 'none' }
    : reject('illegalMove', 'The game end they claim does not match the board');
}

/**
 * #178: checks their claim that the game ended on time. Conceding (`loss`) needs no check, like a
 * resignation. A win must match the clocks at `now`: my clock has run out, tolerance included
 * (clockState() ignores `status`, so it reads the ended record). Its FEN must match its PGN, and
 * its last move must come after mine. A timeout in an untimed game, or
 * a draw on time, is rejected.
 *
 * @param {Record<string, any>} mine
 * @param {Record<string, any>} theirs
 * @param {number} now
 * @returns {GameEndFields | Response} my end fields, or a reject response
 */
function timeoutEnd(mine, theirs, now) {
  const clock = clockState(/** @type {any} */ (mine), /** @type {any} */ (theirs), now);
  if (!clock) {
    return reject('badClock', 'An untimed game cannot end on time');
  }
  const fields = /** @type {GameEndFields} */ (endFieldsFromOpponent(theirs));
  if (theirs.result === 'loss') {
    return fields;
  }
  if (theirs.result !== 'win') {
    return reject('illegalMove', 'A timeout must be a win or a loss');
  }
  // clockState() trusts the claim's FEN (whose turn) and movedAt (when my clock started), so both
  // are checked here. The caller also checks that a claim without a new move keeps the clock of
  // their record it last accepted.
  const replay = replayPGN(theirs.pgn ?? '');
  if (!replay.ok || theirs.fen !== GameStatetoFEN(replay.value)) {
    return reject('badFEN', 'The FEN does not match the game in their timeout claim');
  }
  const movedAt = Date.parse(theirs.clock?.movedAt ?? '');
  const myMovedAt = mine.clock?.movedAt === undefined ? -Infinity : Date.parse(mine.clock.movedAt);
  if (!Number.isFinite(movedAt) || movedAt < myMovedAt - CLOCK_TOLERANCE_MS) {
    return reject('badClock', 'Their last move in the timeout claim is not after mine');
  }
  return clock.flagged === mine.color
    ? fields
    : reject('badClock', 'They claim I ran out of time, but my clock has not run out');
}

/**
 * Whether an ended record says how and for whom it ended, as endFieldsFromOpponent() needs.
 *
 * @param {Record<string, any>} value
 */
function hasEndFields({ termination, result }) {
  return (
    typeof termination === 'string' &&
    termination !== '' &&
    ['win', 'loss', 'draw'].includes(result)
  );
}

/**
 * Whether both records hold exactly the same valid game.
 *
 * @param {Record<string, any>} mine
 * @param {Record<string, any>} theirs
 */
function sameGame(mine, theirs) {
  const [a, b] = [replayPGN(mine.pgn ?? ''), replayPGN(theirs.pgn ?? '')];
  return (
    a.ok &&
    b.ok &&
    a.value.moveHistory.length === b.value.moveHistory.length &&
    GameStatetoFEN(a.value) === GameStatetoFEN(b.value)
  );
}

/**
 * @param {GameEndFields | null} a
 * @param {GameEndFields | null} b
 */
function sameEnd(a, b) {
  return a?.termination === b?.termination && a?.result === b?.result;
}

/**
 * @param {RejectReason} reason
 * @param {string} message
 * @returns {Response}
 */
function reject(reason, message) {
  return { type: 'reject', reason, message };
}
