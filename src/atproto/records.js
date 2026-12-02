// @ts-check
/**
 * records.js — writes the signed-in player's own app.knightsky.game and app.knightsky.reject
 * records, plus pure helpers for invite links and game-end fields.
 *
 * Chess logic stays in the engine: postMove() and gameEndFields() only translate the engine's
 * GameState into record fields. A player can only write their own repo, so every function here
 * changes the player's records, never the opponent's.
 *
 * Status: createInvite (#63) and acceptInvite (#114) still reject with NotImplemented.
 */
import { GameStatetoFEN } from '../engine/index.js';
import { lexicons } from './lexicons.js';
import { GAME, REJECT, codedError, parseAtUri, sendXrpc } from './pds.js';

/** Fields fixed when the game record is created; updateGame() refuses to change them. */
const FIXED_GAME_FIELDS = ['$type', 'opponent', 'color', 'challenge'];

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
 * `termination` and `result`, or either of them without `ended`), StaleRecord (`myRecord` is no
 * longer the latest version, e.g. another tab wrote first), NotMyRecord (`myRecord` is not a game
 * record in the player's repo) or InvalidSubject (`opponentRecord` is not an opponent's game
 * record). Nothing is written when a method rejects, except possibly on NetworkError.
 *
 * After createInvite() or acceptInvite(), call watchGames' add(uri) so the new game is watched.
 *
 * @param {Session} session from initAuth()
 */
export function createRecordWriter(session) {
  const did = session.sub;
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
     * still the latest version; otherwise rejects with StaleRecord. A change set to `undefined`
     * removes that field, e.g. `{ clock: undefined }`.
     *
     * Prefer the shortcuts below; use this for anything they don't cover, e.g. ending the game
     * with gameEndFields().
     *
     * @param {FetchedRecord} myRecord the latest known version of the player's own game record
     * @param {GameChanges} changes
     * @returns {Promise<WrittenRecord>}
     */
    async updateGame(myRecord, changes) {
      const parts = parseAtUri(myRecord?.uri);
      if (parts?.did !== did || parts.collection !== GAME) {
        throw codedError('NotMyRecord', `${myRecord?.uri} is not one of your game records`, {
          uri: myRecord?.uri,
        });
      }
      const fixed = FIXED_GAME_FIELDS.filter((key) => Object.hasOwn(changes, key));
      if (fixed.length) {
        throw codedError('InvalidRecord', `updateGame cannot change ${fixed.join(', ')}`);
      }
      const value = withoutUndefined({ ...myRecord.value, ...changes, $type: GAME });
      return replaceGame(session, myRecord, parts.rkey, value);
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
      const parts = parseAtUri(opponentRecord?.uri);
      if (parts?.collection !== GAME || parts.did === did) {
        throw codedError('InvalidSubject', `${opponentRecord?.uri} is not an opponent's game`, {
          uri: opponentRecord?.uri,
        });
      }
      const subject = { uri: opponentRecord.uri, cid: opponentRecord.cid };
      const value = { $type: REJECT, subject, reason };
      return createRecord(session, REJECT, message === undefined ? value : { ...value, message });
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
 * POSTs an XRPC procedure to the player's PDS, signed by the session.
 *
 * @param {Session} session
 * @param {string} method
 * @param {object} input
 * @param {Parameters<typeof sendXrpc>[2]} [methodError]
 */
function post(session, method, input, methodError) {
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  };
  return sendXrpc(
    () => session.fetchHandler(`/xrpc/${method}`, init),
    { method, host: 'your PDS' },
    methodError,
  );
}

/**
 * Writes a new record to the player's repo. Also meant for createInvite and acceptInvite.
 *
 * @param {Session} session
 * @param {string} collection
 * @param {object} value the record, including `$type`
 * @returns {Promise<WrittenRecord>}
 */
async function createRecord(session, collection, value) {
  assertValidRecord(collection, value);
  const input = { repo: session.sub, collection, record: value };
  const body = await post(session, 'com.atproto.repo.createRecord', input);
  return { uri: body.uri, cid: body.cid };
}

/**
 * Overwrites the player's game record with `value`, only if it is still at `myRecord.cid`.
 *
 * @param {Session} session
 * @param {FetchedRecord} myRecord
 * @param {string} rkey
 * @param {object} value the new record, including `$type`
 * @returns {Promise<WrittenRecord>}
 */
async function replaceGame(session, myRecord, rkey, value) {
  assertValidRecord(GAME, value);
  const input = {
    repo: session.sub,
    collection: GAME,
    rkey,
    record: value,
    swapRecord: myRecord.cid,
  };
  const body = await post(session, 'com.atproto.repo.putRecord', input, (status, error) => {
    if (status === 400 && error.error === 'InvalidSwap') {
      const { uri, cid } = myRecord;
      return codedError('StaleRecord', `${uri} changed since version ${cid}`, { status, uri, cid });
    }
  });
  return { uri: body.uri, cid: body.cid };
}

/**
 * Throws InvalidRecord unless `value` matches its Lexicon and, for a game record, has
 * `termination` and `result` exactly when it is `ended` (a rule the Lexicon cannot express).
 *
 * @param {string} collection
 * @param {any} value
 */
function assertValidRecord(collection, value) {
  try {
    lexicons.assertValidRecord(collection, value);
  } catch (cause) {
    throw codedError('InvalidRecord', `The record does not match the ${collection} lexicon`, {
      cause,
    });
  }
  if (collection !== GAME) {
    return;
  }
  const endFields = ['termination', 'result'].filter((key) => value[key] !== undefined);
  if (value.status === 'ended' ? endFields.length !== 2 : endFields.length > 0) {
    throw codedError(
      'InvalidRecord',
      'A game record has termination and result exactly when its status is ended',
    );
  }
}

/**
 * A copy of `object` without its `undefined` fields.
 *
 * @param {Record<string, unknown>} object
 */
function withoutUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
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
