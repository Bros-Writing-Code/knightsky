// @ts-check
/**
 * records.js — writes the signed-in player's own app.knightsky.game and app.knightsky.reject
 * records, plus pure helpers for invite links and game-end fields.
 *
 * Chess logic stays in the engine: postMove() and gameEndFields() only translate the engine's
 * GameState into record fields. A player can only write their own repo, so every function here
 * changes the player's records, never the opponent's.
 *
 * Status: the shared interface from #119, with createInvite (#63), acceptInvite (#114),
 * updateGame and reject (#73) built.
 */
import { FetchRequestError } from '@atproto/oauth-client-browser';
import { GameStatetoFEN, START_FEN } from '../engine/index.js';
import { lexicons } from './lexicons.js';
import { DID, GAME, REJECT, asCodedError, codedError, parseAtUri, sendXrpc } from './pds.js';

/** Fields fixed when the game record is created; updateGame() refuses to change them. */
const FIXED_GAME_FIELDS = ['$type', 'opponent', 'color', 'challenge'];

/** Record keys are TIDs: 13 base32-sortable characters (see the atproto TID spec). */
const TID = /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/;
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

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
    async createInvite({ opponent, color, clock }) {
      checkTerms(session.sub, { opponent, color, clock });
      const value = newGame({ opponent, color, clock });
      const { uri, cid } = await createRecord(session, GAME, value);
      return { uri, cid, value, link: inviteLink(uri) };
    },

    /**
     * #114: writes an acceptance of `invitation`: the other color, the same clock settings, and
     * `challenge` set to the invitation's URI and CID. The game ID is `invitation.uri`.
     *
     * The acceptance's record key is derived from the invitation's key and the challenger's DID,
     * so a player can only ever have one acceptance of an invitation. Accepting again writes nothing and resolves to it,
     * even once the game has moved on or ended.
     *
     * @param {FetchedRecord} invitation the challenger's record, e.g. read with
     *   createPdsReader().getRecord(parseInviteLink(location.href))
     * @returns {Promise<WrittenRecord>}
     */
    acceptInvite(invitation) {
      return acceptOnce(session, invitation);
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
    reject(opponentRecord, reason, message) {
      return writeReject(session, opponentRecord, reason, message);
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
  const body = await callPds(
    session,
    'com.atproto.repo.putRecord',
    { body: input },
    (status, error) => {
      if (status === 400 && error.error === 'InvalidSwap') {
        const { uri, cid } = myRecord;
        return codedError('StaleRecord', `${uri} changed since version ${cid}`, {
          status,
          uri,
          cid,
        });
      }
    },
  );
  return { uri: body.uri, cid: body.cid, value };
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

/**
 * Writes a reject record about `opponentRecord`, after checking it is an opponent's game record.
 *
 * @param {Session} session
 * @param {FetchedRecord} opponentRecord
 * @param {RejectReason} reason
 * @param {string} [message]
 * @returns {Promise<WrittenRecord>}
 */
async function writeReject(session, opponentRecord, reason, message) {
  const parts = parseAtUri(opponentRecord?.uri);
  if (parts?.collection !== GAME || parts.did === session.sub) {
    throw codedError('InvalidSubject', `${opponentRecord?.uri} is not an opponent's game`, {
      uri: opponentRecord?.uri,
    });
  }
  const subject = { uri: opponentRecord.uri, cid: opponentRecord.cid };
  const value = { $type: REJECT, subject, reason };
  return createRecord(session, REJECT, message === undefined ? value : { ...value, message });
}

/**
 * Writes the acceptance of `invitation` at its acceptance key (see acceptanceKey), unless the
 * player already has it.
 *
 * @param {Session} session
 * @param {FetchedRecord} invitation
 * @returns {Promise<WrittenRecord>}
 */
async function acceptOnce(session, invitation) {
  const parts = parseAtUri(invitation?.uri);
  if (parts?.collection !== GAME || !TID.test(parts.rkey)) {
    throw codedError('InvalidRecord', `${invitation?.uri} is not a game record`);
  }
  const rkey = acceptanceKey(parts.rkey, parts.did);
  if (!TID.test(rkey)) {
    throw codedError('InvalidRecord', `${invitation.uri} has no acceptance record key`);
  }
  const existing = await findMyAcceptance(session, rkey, invitation.uri, parts.did);
  if (existing) {
    return existing;
  }
  const challenger = checkInvitation(session.sub, invitation);
  const { color, clock } = invitation.value;
  const value = {
    ...newGame({ opponent: challenger, color: color === 'white' ? 'black' : 'white', clock }),
    challenge: { uri: invitation.uri, cid: invitation.cid },
  };
  try {
    return await createRecord(session, GAME, value, rkey);
  } catch (error) {
    // Another tab may have written it first, or the write succeeded but its response was
    // lost. Either way the acceptance is now at `rkey`.
    const written = await findMyAcceptance(session, rkey, invitation.uri, challenger).catch(
      () => null,
    );
    if (written) {
      return written;
    }
    throw error;
  }
}

/** @param {string} collection @param {unknown} value */
function matchesLexicon(collection, value) {
  try {
    lexicons.assertValidRecord(collection, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A game record with no moves yet, timed if `clock` is given.
 *
 * @param {{ opponent: string, color: string, clock?: { initialMs: number, incrementMs: number } }} terms
 * @returns {Record<string, unknown>}
 */
function newGame({ opponent, color, clock }) {
  /** @type {Record<string, unknown>} */
  const value = { $type: GAME, opponent, color, pgn: '', fen: START_FEN, status: 'active' };
  if (clock) {
    const { initialMs, incrementMs } = clock;
    value.clock = { initialMs, incrementMs, remainingMs: initialMs };
  }
  return value;
}

/**
 * Throws InvalidRecord, with a readable message, for game terms a record can't hold.
 *
 * @param {string} myDid
 * @param {{ opponent: string, color: string, clock?: { initialMs: number, incrementMs: number } }} terms
 */
function checkTerms(myDid, { opponent, color, clock }) {
  if (typeof opponent !== 'string' || !DID.test(opponent)) {
    throw codedError('InvalidRecord', `opponent must be a DID, got ${opponent}`);
  }
  if (opponent === myDid) {
    throw codedError('InvalidRecord', 'a game needs two different players');
  }
  if (color !== 'white' && color !== 'black') {
    throw codedError('InvalidRecord', `color must be white or black, got ${color}`);
  }
  const validClock =
    !clock ||
    (Number.isSafeInteger(clock.initialMs) &&
      clock.initialMs >= 1 &&
      Number.isSafeInteger(clock.incrementMs) &&
      clock.incrementMs >= 0);
  if (!validClock) {
    throw codedError('InvalidRecord', 'clock needs integer initialMs >= 1 and incrementMs >= 0');
  }
}

/**
 * Throws InvalidRecord unless `invitation` is an unanswered invitation to me, with no moves.
 * It comes from another player's repo, so nothing in it is trusted.
 *
 * @param {string} myDid
 * @param {FetchedRecord} invitation
 * @returns {string} the challenger's DID
 */
function checkInvitation(myDid, invitation) {
  const parts = parseAtUri(invitation?.uri);
  const value = invitation?.value;
  const isOpenInvitation =
    parts?.collection === GAME &&
    typeof invitation.cid === 'string' &&
    value?.opponent === myDid &&
    value.challenge === undefined &&
    value.status === 'active' &&
    value.pgn === '' &&
    value.fen === START_FEN &&
    matchesLexicon(GAME, value);
  if (!parts || !isOpenInvitation) {
    throw codedError('InvalidRecord', `${invitation?.uri} is not an open invitation to you`);
  }
  checkTerms(myDid, { opponent: parts.did, color: value.color, clock: value.clock });
  return parts.did;
}

/**
 * The player's acceptance of `invitationUri` from `challenger` at `rkey`, or null if there is
 * none. Only a valid acceptance counts, as on the challenger's side (watchGames' isAcceptance).
 *
 * @param {Session} session
 * @param {string} rkey
 * @param {string} invitationUri
 * @param {string} challenger
 * @returns {Promise<WrittenRecord | null>}
 */
async function findMyAcceptance(session, rkey, invitationUri, challenger) {
  let record;
  try {
    const params = { repo: session.sub, collection: GAME, rkey };
    record = await callPds(session, 'com.atproto.repo.getRecord', { params });
  } catch (error) {
    if (asCodedError(error).code === 'RecordNotFound') {
      return null;
    }
    throw error;
  }
  const { uri, cid, value } = record;
  const accepts =
    value?.challenge?.uri === invitationUri &&
    value.opponent === challenger &&
    matchesLexicon(GAME, value);
  return accepts ? { uri, cid, value } : null;
}

/**
 * The record key of a player's acceptance of `challenger`'s invitation at `invitationKey`. Every
 * client derives the same key, so a player has at most one acceptance per invitation.
 *
 * A TID is a microsecond timestamp followed by a 10-bit clock ID. The acceptance is one
 * microsecond after the invitation, so it sorts after it (watchGames' isAcceptance needs that),
 * and its clock ID comes from a hash of the challenger's DID, so two challengers' invitations with
 * the same key almost always (1023 in 1024) get different acceptance keys. Not a defence against
 * someone copying a key on purpose: DIDs are public, and a matching one is cheap to find.
 *
 * @param {string} invitationKey a valid TID
 * @param {string} challenger the challenger's DID
 */
function acceptanceKey(invitationKey, challenger) {
  const timestamp = decodeTid(invitationKey) >> 10n;
  return encodeTid(((timestamp + 1n) << 10n) | BigInt(fnv1a(challenger) & 1023));
}

/** @param {string} tid */
function decodeTid(tid) {
  let value = 0n;
  for (const char of tid) {
    value = value * 32n + BigInt(TID_ALPHABET.indexOf(char));
  }
  return value;
}

/** @param {bigint} value */
function encodeTid(value) {
  let tid = '';
  for (let i = 0; i < 13; i += 1) {
    tid = TID_ALPHABET[Number(value % 32n)] + tid;
    value /= 32n;
  }
  return tid;
}

/**
 * The 32-bit FNV-1a hash of `text`: small, fast, and the same in every client.
 *
 * @param {string} text
 */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Creates a record in the signed-in player's repo, under `rkey` or else a key the PDS picks (a
 * TID). The PDS doesn't know our lexicons, so the record is checked here.
 *
 * @param {Session} session
 * @param {string} collection
 * @param {Record<string, unknown>} record
 * @param {string} [rkey]
 * @returns {Promise<WrittenRecord>}
 */
async function createRecord(session, collection, record, rkey) {
  assertValidRecord(collection, record);
  const body = { repo: session.sub, collection, record, ...(rkey ? { rkey } : {}) };
  const { uri, cid } = await callPds(session, 'com.atproto.repo.createRecord', { body });
  return { uri, cid, value: record };
}

/**
 * Calls an XRPC method on the player's own PDS, signed by the session: a GET with `params`, or a
 * POST of `body`. Errors are those of pds.js's sendXrpc, plus RecordNotFound. Sign-in failures
 * (e.g. an expired session) are rethrown as is, so the UI can ask the player to sign in again.
 *
 * @param {Session} session
 * @param {string} method
 * @param {{ params?: Record<string, string>, body?: unknown }} request
 * @param {Parameters<typeof sendXrpc>[2]} [methodError] the method's own errors
 * @returns {Promise<any>} the response's JSON body
 */
function callPds(session, method, { params, body }, methodError) {
  const query = params ? `?${new URLSearchParams(params)}` : '';
  const init =
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        };
  return sendXrpc(
    () => session.fetchHandler(`/xrpc/${method}${query}`, init),
    // The session reports connection failures as FetchRequestError.
    { method, host: 'your PDS', isNetworkError: (error) => error instanceof FetchRequestError },
    (status, error) =>
      methodError?.(status, error) ??
      (status === 400 && error.error === 'RecordNotFound'
        ? codedError('RecordNotFound', `${method}: record not found`, { status })
        : undefined),
  );
}

function defaultSiteUrl() {
  return new URL(import.meta.env.BASE_URL, location.origin).href;
}
