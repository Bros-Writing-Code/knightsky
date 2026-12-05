// @ts-check
/**
 * referee.js — decides whether to accept a new version of the opponent's game record.
 *
 * Each client is the referee (ADR 0001): the opponent's record is untrusted, so its PGN is
 * replayed against the history both players agreed on, and its FEN and end claims are checked
 * with the engine. Pure: no network and no stored state.
 */
import { gameEndFields } from '../../atproto/records.js';
import { GameStatetoFEN, moveToUCI, nextMove, replayPGN } from '../../engine/index.js';

/** Terminations the engine can confirm from the replayed position. */
const ENGINE_TERMINATIONS = new Set([
  'checkmate',
  'stalemate',
  'insufficientMaterial',
  'threefoldRepetition',
  'fivefoldRepetition',
  'fiftyMoveRule',
  'seventyFiveMoveRule',
]);

/** The only result the record owner can claim for these terminations. */
const RESULT_BY_TERMINATION = { resignation: 'loss', agreement: 'draw' };

/** @type {Record<import('../../engine/pgn.js').NextMoveCode, RejectReason>} */
const REASON_BY_NEXT_MOVE_CODE = {
  INVALID_PGN: 'illegalMove',
  INVALID_PREVIOUS: 'badPrev',
  GAME_OVER: 'badPrev',
  CHANGED_MOVE: 'badPrev',
  NO_NEW_MOVE: 'badPrev',
  TOO_MANY_MOVES: 'badPrev',
};

/**
 * @typedef {import('../../engine/types.js').GameState} GameState
 * @typedef {import('../../atproto/records.js').RejectReason} RejectReason
 * @typedef {import('../../atproto/records.js').PlayerColor} PlayerColor
 * @typedef {{ pgn: string, state: GameState }} Position
 * @typedef {{ myColor: PlayerColor, myStatus: string }} Me
 * @typedef {{ ok: true, position: Position, moved: boolean }
 *   | { ok: false, reason: RejectReason, message: string }} Verdict
 *   `moved` is false for updates that add no move: a draw offer, a resignation, or a record that
 *   is still one move behind mine.
 */

/**
 * Judges a new version of the opponent's record against the accepted history, checking in the
 * order of ADR 0001: wrongTurn, badPrev, illegalMove, badFEN, then the status claims
 * (noDrawOffer, badTermination). The record must already be valid against the lexicon.
 *
 * @param {Position} accepted the history both players agree on
 * @param {Me} me my color and my record's status
 * @param {{ pgn: string, fen: string, status: string, termination?: string, result?: string }} record
 *   the value of the opponent's record
 * @returns {Verdict}
 */
export function judgeOpponentRecord(accepted, me, record) {
  const replayed = replayPGN(record.pgn);
  const moved = !(replayed.ok && isPrefix(replayed.value, accepted.state));
  /** @type {GameState} */
  let state;
  if (!moved) {
    state = /** @type {{ value: GameState }} */ (replayed).value;
  } else {
    if (accepted.state.currentTurn === me.myColor[0]) {
      return refuse('wrongTurn', 'Moved when it was not your turn');
    }
    const next = nextMove(accepted.pgn, record.pgn);
    if (!next.ok) {
      return refuse(REASON_BY_NEXT_MOVE_CODE[next.code], next.error);
    }
    state = next.value.state;
  }
  if (record.fen !== GameStatetoFEN(state)) {
    return refuse('badFEN', 'The FEN does not match the position after the PGN');
  }
  return (
    judgeStatus(state, me, record) ?? { ok: true, position: { pgn: record.pgn, state }, moved }
  );
}

/**
 * Checks a draw acceptance or an `ended` claim. Timeout and unknown terminations can't be checked
 * yet (clocks are #64), so only their presence is.
 *
 * @param {GameState} state the position after the opponent's PGN
 * @param {Me} me
 * @param {{ status: string, termination?: string, result?: string }} record
 * @returns {Verdict | null} a refusal, or null if the claims hold
 */
function judgeStatus(state, me, record) {
  const { status, termination, result } = record;
  if (status !== 'ended') {
    return null;
  }
  if (!termination || !result) {
    return refuse('badTermination', 'An ended game needs a termination and a result');
  }
  if (termination === 'agreement' && me.myStatus !== 'drawOffered') {
    return refuse('noDrawOffer', 'No draw was offered');
  }
  const theirColor = me.myColor === 'white' ? 'black' : 'white';
  const expected = ENGINE_TERMINATIONS.has(termination)
    ? gameEndFields(state, theirColor)
    : { termination, result: RESULT_BY_TERMINATION[termination] ?? result };
  if (expected?.termination !== termination || expected.result !== result) {
    return refuse('badTermination', `The board does not show ${termination} with a ${result}`);
  }
  return null;
}

/**
 * True if `state`'s moves are the first moves of `accepted`'s, including all of them.
 *
 * @param {GameState} state
 * @param {GameState} accepted
 */
function isPrefix(state, accepted) {
  return (
    state.moveHistory.length <= accepted.moveHistory.length &&
    state.moveHistory.every((move, i) => moveToUCI(move) === moveToUCI(accepted.moveHistory[i]))
  );
}

/**
 * @param {RejectReason} reason
 * @param {string} message
 * @returns {Verdict}
 */
function refuse(reason, message) {
  return { ok: false, reason, message };
}
