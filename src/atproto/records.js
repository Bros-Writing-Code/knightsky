// @ts-check
/**
 * records.js — writes the signed-in player's own app.knightsky.game and app.knightsky.reject
 * records, plus pure helpers for invite links and game-end fields.
 *
 * Chess logic stays in the engine: postMove() and gameEndFields() only translate the engine's
 * GameState into record fields. A player can only write their own repo, so every function here
 * changes the player's records, never the opponent's.
 *
 * Status: the shared interface from #119. createInvite (#63) is built; the other network functions
 * are filled in by #73 (writes) and #114 (acceptInvite) and until then reject with NotImplemented.
 */
import { FetchRequestError } from '@atproto/oauth-client-browser';
import { GameStatetoFEN, START_FEN } from '../engine/index.js';
import { DID, GAME, codedError, parseAtUri, rateLimitReset } from './pds.js';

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
 * @typedef {{ uri: string, cid: string, value: any }} WrittenRecord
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
    async createInvite({ opponent, color, clock }) {
      checkInvite(session.sub, { opponent, color, clock });
      /** @type {Record<string, unknown>} */
      const value = { $type: GAME, opponent, color, pgn: '', fen: START_FEN, status: 'active' };
      if (clock) {
        const { initialMs, incrementMs } = clock;
        value.clock = { initialMs, incrementMs, remainingMs: initialMs };
      }
      const { uri, cid } = await createRecord(session, GAME, value);
      return { uri, cid, value, link: inviteLink(uri) };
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
     *
     * @param {FetchedRecord} myRecord
     */
    offerDraw(myRecord) {
      return writer.updateGame(myRecord, { status: 'drawOffered' });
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

/**
 * Throws InvalidRecord if an invite would not match the Lexicon. Our Lexicon is unknown to the
 * PDS, so it won't validate the record for us.
 *
 * @param {string} myDid
 * @param {{ opponent: string, color: string, clock?: { initialMs: number, incrementMs: number } }} invite
 */
function checkInvite(myDid, { opponent, color, clock }) {
  if (typeof opponent !== 'string' || !DID.test(opponent)) {
    throw codedError('InvalidRecord', `createInvite: opponent must be a DID, got ${opponent}`);
  }
  if (opponent === myDid) {
    throw codedError('InvalidRecord', 'createInvite: you cannot invite yourself');
  }
  if (color !== 'white' && color !== 'black') {
    throw codedError('InvalidRecord', `createInvite: color must be white or black, got ${color}`);
  }
  const validClock =
    !clock ||
    (Number.isSafeInteger(clock.initialMs) &&
      clock.initialMs >= 1 &&
      Number.isSafeInteger(clock.incrementMs) &&
      clock.incrementMs >= 0);
  if (!validClock) {
    throw codedError(
      'InvalidRecord',
      'createInvite: clock needs integer initialMs >= 1 and incrementMs >= 0',
    );
  }
}

/**
 * Creates a record in the signed-in player's repo; the PDS picks the record key (a TID).
 * Errors match pds.js's reads.
 *
 * @param {Session} session
 * @param {string} collection
 * @param {Record<string, unknown>} record
 * @returns {Promise<{ uri: string, cid: string }>}
 */
async function createRecord(session, collection, record) {
  const method = 'com.atproto.repo.createRecord';
  let response;
  try {
    response = await session.fetchHandler(`/xrpc/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repo: session.sub, collection, record }),
    });
  } catch (cause) {
    // The session reports connection failures as FetchRequestError; login failures (e.g. an
    // expired session) keep their own error so the UI can ask the player to sign in again.
    if (cause instanceof FetchRequestError) {
      throw codedError('NetworkError', 'Could not reach your PDS', { cause });
    }
    throw cause;
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok) {
    return { uri: body.uri, cid: body.cid };
  }
  if (response.status === 429) {
    throw codedError('RateLimited', 'Your PDS is rate limiting requests', {
      status: 429,
      resetAt: rateLimitReset(response),
    });
  }
  throw codedError('HttpError', `${method} failed (${response.status})`, {
    status: response.status,
  });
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
