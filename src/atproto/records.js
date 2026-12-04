// @ts-check
/**
 * records.js — writes the signed-in player's own app.knightsky.game and app.knightsky.reject
 * records, plus pure helpers for invite links, game-end fields and draw offers.
 *
 * Chess logic stays in the engine: postMove() and gameEndFields() only translate the engine's
 * GameState into record fields. A player can only write their own repo, so every function here
 * changes the player's records, never the opponent's.
 *
 * Status: the shared interface from #119. The network functions are filled in by #73 (writes),
 * #63 (createInvite) and #114 (acceptInvite); until then they reject with NotImplemented.
 */
import { GameStatetoFEN, replayPGN } from '../engine/index.js';
import { GAME, codedError, parseAtUri } from './pds.js';

/** The query parameter of an invite link that carries the game ID. */
const INVITE_PARAM = 'game';

/** Engine draw reasons (kebab-case) mapped to Lexicon termination values (camelCase). */
const TERMINATION_BY_DRAW_REASON = {
  stalemate: 'stalemate',
  'insufficient-material': 'insufficientMaterial',
  'threefold-repetition': 'threefoldRepetition',
  'fivefold-repetition': 'fivefoldRepetition',
  'fifty-move-rule': 'fiftyMoveRule',
  'seventy-five-move-rule': 'seventyFiveMoveRule',
  agreement: 'agreement',
};

/**
 * @typedef {import('./pds.js').FetchedRecord} FetchedRecord
 * @typedef {{ uri: string, cid: string }} WrittenRecord The new version of the record. Pass it
 *   (with the value you wrote) as `myRecord` to the next update, or wait for watchGames to report
 *   it as `myRecordUpdated`.
 * @typedef {'white' | 'black'} PlayerColor
 * @typedef {{ initialMs: number, incrementMs: number, remainingMs: number, movedAt?: string }} Clock
 * @typedef {'win' | 'loss' | 'draw'} GameResult
 * @typedef {{ status: 'ended', termination: string, result: GameResult }} GameEndFields
 * @typedef {{
 *   pgn?: string,
 *   fen?: string,
 *   status?: 'active' | 'drawOffered' | 'ended',
 *   termination?: string,
 *   result?: GameResult,
 *   clock?: Clock,
 * }} GameChanges Fields to change. `opponent`, `color` and `challenge` never change after the
 *   record is created, so they are not accepted here.
 * @typedef {'wrongTurn' | 'badPrev' | 'illegalMove' | 'badFEN' | 'noDrawOffer' | 'badClock'} RejectReason
 * @typedef {import('@atproto/oauth-client-browser').OAuthSession} Session
 */

/**
 * Creates the writer for the signed-in player's records.
 *
 * Every method returns a promise that rejects with a CodedError: NetworkError, RateLimited,
 * HttpError, InvalidRecord (the write would not match the Lexicon, including `ended` without
 * `termination` and `result`), or StaleRecord (`myRecord` is no longer the latest version, e.g.
 * another tab wrote first; nothing was written).
 *
 * After createInvite() or acceptInvite(), call watchGames' add(uri) so the new game is watched.
 *
 * @param {Session} session from initAuth()
 */
export function createRecordWriter(session) {
  const writer = {
    /**
     * #63: writes an invitation (a game record without `challenge`) to the player's repo.
     *
     * @param {{ opponent: string, color: PlayerColor, clock?: { initialMs: number, incrementMs: number } }} invite
     *   `opponent` is a DID; getProfile(handle) returns it for a handle. `color` is the
     *   challenger's own color.
     * @returns {Promise<WrittenRecord & { link: string }>} `link` is inviteLink(uri).
     */
    async createInvite(invite) {
      throw notImplemented('createInvite', '#63', session, invite);
    },

    /**
     * #114: writes an acceptance of `invitation`: the other color, the same clock settings, and
     * `challenge` set to the invitation's URI and CID. The game ID is `invitation.uri`.
     *
     * @param {FetchedRecord} invitation the challenger's record, e.g. read with
     *   createPdsReader().getRecord(parseInviteLink(location.href))
     * @returns {Promise<WrittenRecord>}
     */
    async acceptInvite(invitation) {
      throw notImplemented('acceptInvite', '#114', session, invitation);
    },

    /**
     * #73: replaces `myRecord` with its value plus `changes`. Only succeeds if `myRecord.cid` is
     * still the latest version; otherwise rejects with StaleRecord.
     *
     * Prefer the shortcuts below; use this for anything they don't cover, e.g. ending the game
     * with gameEndFields().
     *
     * @param {FetchedRecord} myRecord the latest known version of the player's own game record
     * @param {GameChanges} changes
     * @returns {Promise<WrittenRecord>}
     */
    async updateGame(myRecord, changes) {
      throw notImplemented('updateGame', '#73', session, myRecord, changes);
    },

    /**
     * #73: writes a reject record about one exact version of the opponent's game record. It does
     * not end the game or change the player's own record.
     *
     * @param {FetchedRecord} opponentRecord the offending version
     * @param {RejectReason} reason
     * @param {string} [message] optional plain text for the opponent
     * @returns {Promise<WrittenRecord>}
     */
    async reject(opponentRecord, reason, message) {
      throw notImplemented('reject', '#73', session, opponentRecord, reason, message);
    },

    /**
     * Records the player's move in one write: `pgn`, the `fen` of `state`, and the status. If the
     * move ends the game (checkmate, stalemate, a draw rule), the record is `ended` with its
     * `termination` and `result` (see gameEndFields()). Otherwise it is `active`, which withdraws
     * any draw offer the player made; moving is also how to decline the opponent's offer.
     *
     * @param {FetchedRecord} myRecord
     * @param {{ pgn: string, state: import('../engine/types.js').GameState, clock?: Clock }} move
     *   the value of the engine's appendMove(), plus the updated clock in timed games
     */
    postMove(myRecord, { pgn, state, clock }) {
      const status = gameEndFields(state, myRecord.value.color) ?? { status: 'active' };
      const changes = { pgn, fen: GameStatetoFEN(state), ...status };
      return writer.updateGame(myRecord, clock ? { ...changes, clock } : changes);
    },

    /**
     * #116: offers a draw. The opponent accepts with acceptDraw() or declines by moving.
     * Also writes the current game, so my record is in sync with the opponent's latest move: an
     * offer made on my turn would otherwise look declined to drawState(), because the opponent's
     * record would hold one more move than mine.
     *
     * @param {FetchedRecord} myRecord
     * @param {{ pgn: string, state: import('../engine/types.js').GameState }} game the current game (the opponent's latest,
     *   validated PGN when offering on my turn) and its engine state
     */
    offerDraw(myRecord, { pgn, state }) {
      return writer.updateGame(myRecord, {
        pgn,
        fen: GameStatetoFEN(state),
        status: 'drawOffered',
      });
    },

    /**
     * #116: accepts the opponent's draw offer. Only valid while the opponent's record has
     * `status: 'drawOffered'`; otherwise the opponent rejects it with noDrawOffer.
     *
     * @param {FetchedRecord} myRecord
     */
    acceptDraw(myRecord) {
      return writer.updateGame(myRecord, {
        status: 'ended',
        termination: 'agreement',
        result: 'draw',
      });
    },

    /**
     * #117: resigns the game.
     *
     * @param {FetchedRecord} myRecord
     */
    resign(myRecord) {
      return writer.updateGame(myRecord, {
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
    },
  };
  return writer;
}

/**
 * The link that opens a game's invitation, e.g. for the challenger to copy (#68).
 *
 * @param {string} gameUri the invitation's AT-URI (the game ID)
 * @param {string} [siteUrl] the app's base URL; defaults to the current deployment
 * @returns {string}
 */
export function inviteLink(gameUri, siteUrl = defaultSiteUrl()) {
  if (parseAtUri(gameUri)?.collection !== GAME) {
    throw new TypeError(`inviteLink: expected an AT-URI of a ${GAME} record`);
  }
  const url = new URL(siteUrl);
  url.search = new URLSearchParams({ [INVITE_PARAM]: gameUri }).toString();
  url.hash = '';
  return url.href;
}

/**
 * The game ID in an invite link (#115), or null if the URL is not a valid invite link. The link
 * comes from another person, so the URI is checked and nothing else in it is used.
 *
 * @param {string} link
 * @returns {string | null}
 */
export function parseInviteLink(link) {
  let gameUri;
  try {
    gameUri = new URL(link).searchParams.get(INVITE_PARAM);
  } catch {
    return null;
  }
  return parseAtUri(gameUri)?.collection === GAME ? gameUri : null;
}

/**
 * The fields that end the player's game record when the engine says the game is over (#118), or
 * null while it is still active. Pass the result to updateGame().
 *
 * @param {import('../engine/types.js').GameState} state the engine's state after the last move
 * @param {PlayerColor} myColor the record owner's color
 * @returns {GameEndFields | null}
 */
export function gameEndFields(state, myColor) {
  if (state.status === 'checkmate') {
    const result = state.winner === myColor[0] ? 'win' : 'loss';
    return { status: 'ended', termination: 'checkmate', result };
  }
  if (state.status === 'stalemate' || state.status === 'draw') {
    const termination = state.drawReason && TERMINATION_BY_DRAW_REASON[state.drawReason];
    if (!termination) {
      throw new TypeError(`gameEndFields: unknown draw reason ${state.drawReason}`);
    }
    return { status: 'ended', termination, result: 'draw' };
  }
  return null;
}

/** @type {Record<GameResult, GameResult>} The opposite result, for the other player's record. */
const OPPOSITE_RESULT = { win: 'loss', loss: 'win', draw: 'draw' };

/**
 * How many moves (plies) a record's PGN holds, or null if it isn't a valid game. The PGN comes
 * from another client and is untrusted, so it is replayed with the engine, which handles tags and
 * comments and rejects illegal moves. Replaying a game takes well under a millisecond.
 *
 * @param {string | undefined} pgn
 * @returns {number | null}
 */
function plyCount(pgn) {
  const replay = replayPGN(pgn ?? '');
  return replay.ok ? replay.value.moveHistory.length : null;
}

/**
 * Whether `offerer`'s record holds a draw offer that still stands: it says `drawOffered` and the
 * other player has not moved since. Moving declines an offer, but the offerer's record keeps
 * `drawOffered` until their own next move, so the move counts tell a stale offer apart. A record
 * whose PGN isn't a valid game can't hold a standing offer.
 *
 * @param {{ status?: string, pgn?: string }} offerer
 * @param {{ pgn?: string }} other
 */
function offerStands(offerer, other) {
  if (offerer.status !== 'drawOffered') {
    return false;
  }
  const [offererPlies, otherPlies] = [plyCount(offerer.pgn), plyCount(other.pgn)];
  return offererPlies !== null && otherPlies !== null && otherPlies <= offererPlies;
}

/**
 * Where a draw offer stands, from the record owner's side (#116), for the Play screen's
 * "Offer draw" / "Accept draw" buttons. Pass both records' values, e.g. from watchGames.
 *
 * - 'agreed': either record ended the game by agreement (acceptDraw() was called).
 * - 'theyOffered': the opponent's offer stands; show "Accept draw" (accept with acceptDraw(),
 *   decline by moving). Wins over 'iOffered' if both offered, so the game can end.
 * - 'iOffered': my offer stands; the opponent has not answered yet.
 * - 'none': no offer, an offer was declined by a move, the game ended another way, or a
 *   record's PGN isn't a valid game.
 *
 * @param {{ status?: string, termination?: string, pgn?: string }} myValue
 * @param {{ status?: string, termination?: string, pgn?: string }} theirValue
 * @returns {'none' | 'iOffered' | 'theyOffered' | 'agreed'}
 * @example drawState({ status: 'active', pgn: '1. e4' }, { status: 'drawOffered', pgn: '1. e4 e5' }) // 'theyOffered'
 */
export function drawState(myValue, theirValue) {
  const agreed = (/** @type {{ status?: string, termination?: string }} */ value) =>
    value.status === 'ended' && value.termination === 'agreement';
  if (agreed(myValue) || agreed(theirValue)) {
    return 'agreed';
  }
  if (myValue.status === 'ended' || theirValue.status === 'ended') {
    return 'none';
  }
  if (offerStands(theirValue, myValue)) {
    return 'theyOffered';
  }
  return offerStands(myValue, theirValue) ? 'iOffered' : 'none';
}

/**
 * The fields that end my record after the opponent's record ended the game (#118): their
 * resignation, their acceptance of my draw offer, or their game-ending move. Same termination,
 * opposite result (their 'loss' is my 'win'). Returns null while their record is not ended.
 * Pass the result to updateGame().
 *
 * The fields are the opponent's claim. Check what the board can show first: for checkmate or a
 * draw rule, gameEndFields() on the replayed state gives the same fields; for 'agreement', my own
 * offer must have stood (drawState() was 'iOffered').
 *
 * @param {{ status?: string, termination?: string, result?: GameResult }} theirValue
 * @returns {GameEndFields | null}
 * @example endFieldsFromOpponent({ status: 'ended', termination: 'resignation', result: 'loss' })
 *   // { status: 'ended', termination: 'resignation', result: 'win' }
 */
export function endFieldsFromOpponent(theirValue) {
  const { status, termination, result } = theirValue;
  if (status !== 'ended') {
    return null;
  }
  if (!termination || !result || !(result in OPPOSITE_RESULT)) {
    throw new TypeError('endFieldsFromOpponent: an ended record needs termination and result');
  }
  return { status: 'ended', termination, result: OPPOSITE_RESULT[result] };
}

function defaultSiteUrl() {
  return new URL(import.meta.env.BASE_URL, location.origin).href;
}

/**
 * @param {string} name
 * @param {string} issue
 * @param {...unknown} _args ignored; keeps the stubs' parameters in use for the linter
 */
function notImplemented(name, issue, ..._args) {
  return codedError('NotImplemented', `records.${name} is not implemented yet (${issue})`);
}
