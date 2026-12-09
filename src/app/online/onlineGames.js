// @ts-check
/**
 * onlineGames.js — the signed-in player's online games, ready for the board.
 *
 * watchGames reports records but knows no chess; the engine knows chess but no records. This
 * module joins them: it has respondToOpponent() referee every opponent record, writes reject
 * records for bad ones, and writes the player's moves. See docs/adr/0010-online-games-store.md.
 */
import { clockBeforeMove, clockError, clockState, nextClock } from '../../atproto/clock.js';
import { codedError, asCodedError } from '../../atproto/pds.js';
import { drawState, endFieldsFromOpponent, gameEndFields } from '../../atproto/records.js';
import { respondToOpponent } from '../../atproto/respond.js';
import { watchGames } from '../../atproto/watchGames.js';
import { appendMove, GameStatetoFEN, replayPGN } from '../../engine/index.js';

/** The lexicon caps a reject message at 200 graphemes; engine errors quote untrusted SAN. */
const MAX_MESSAGE_LENGTH = 200;
const START = /** @type {Position} */ ({
  pgn: '',
  state: /** @type {{ value: GameState }} */ (replayPGN('')).value,
});

/**
 * @typedef {import('../../engine/types.js').GameState} GameState
 * @typedef {import('../../atproto/pds.js').FetchedRecord} FetchedRecord
 * @typedef {import('../../atproto/pds.js').CodedError} CodedError
 * @typedef {import('../../atproto/records.js').PlayerColor} PlayerColor
 * @typedef {import('../../atproto/records.js').GameResult} GameResult
 * @typedef {import('../../atproto/records.js').RejectReason} RejectReason
 * @typedef {{ pgn: string, state: GameState }} Position
 * @typedef {Pick<ReturnType<typeof import('../../atproto/records.js').createRecordWriter>,
 *   'createInvite' | 'cancelInvite' | 'postMove' | 'updateGame' | 'offerDraw' | 'acceptDraw' |
 *   'reject' | 'resign'>} Writer
 * @typedef {'waiting' | 'myTurn' | 'theirTurn' | 'sending' | 'ended'} Phase
 *   waiting: the invitation is not accepted yet; sending: my move or draw change is being written.
 * @typedef {{
 *   gameId: string,
 *   opponentDid: string,
 *   myColor: PlayerColor,
 *   pgn: string,
 *   phase: Phase,
 *   outcome: { termination: string, result: GameResult } | null,
 *   drawOffered: boolean,
 *   canResign: boolean,
 *   canCancel: boolean,
 *   openInvite: boolean,
 *   rejection: { reason: string, message?: string } | null,
 *   refused: RejectReason | null,
 *   error: CodedError | null,
 *   timeControl: { initialMs: number, incrementMs: number } | null,
 * }} OnlineGame What the UI shows. `rejection` is the opponent's rejection of my current move;
 *   `refused` is my rejection of their latest record; `error` is a failed write of my move;
 *   `timeControl` is null for an untimed game (#65).
 * @typedef {{
 *   gameId: string,
 *   opponentDid: string,
 *   mine: FetchedRecord,
 *   minePosition: Position | null,
 *   opponent: FetchedRecord | null,
 *   theirs: Position | null,
 *   pending: Position | null,
 *   pendingClock: import('../../atproto/records.js').Clock | null,
 *   rejection: FetchedRecord | null,
 *   refused: RejectReason | null,
 *   judged: Set<string>,
 *   error: CodedError | null,
 *   resigning: boolean,
 *   cancelling: boolean,
 * }} Entry `mine` is my latest record, including writes the stream has not echoed yet;
 *   `opponent`/`theirs` the latest opponent record that passed the referee; `judged` the CIDs of
 *   opponent versions refereed this session, so each bad version gets one reject record.
 */

/**
 * Watches every ongoing game of `myDid` and keeps each one's agreed position.
 *
 * - onChange(gameId, kind): a game changed. `kind` is `moved` when the opponent made a move that
 *   passed the referee, otherwise `updated`. Read the game with get(); it is undefined once my
 *   invite was cancelled, here or in another tab (#225).
 * - onError(gameId | null, error): watchGames errors, a failed reject write, or an opponent record
 *   that names another player. Watching continues.
 *
 * @param {{
 *   myDid: string,
 *   writer: Writer,
 *   onChange: (gameId: string, kind: 'moved' | 'updated') => void,
 *   onError: (gameId: string | null, error: CodedError) => void,
 *   onReconnect?: () => void,
 *   watch?: typeof watchGames,
 *   now?: () => number,
 * }} options `watch` and `now` (milliseconds since the epoch) are replaceable for tests.
 */
export function createOnlineGames({
  myDid,
  writer,
  onChange,
  onError,
  onReconnect,
  watch,
  now = Date.now,
}) {
  /** @type {Map<string, Entry>} */
  const entries = new Map();
  /**
   * Every version of my records seen or written. A snapshot can carry an older version than one I
   * just wrote, or echo my own write; only an unseen CID is news (a write from another tab).
   */
  const myCids = new Set();
  /** Cancelled invites (#225). watchGames keeps reporting them, which must not bring them back. */
  const dropped = new Set();
  let stopped = false;

  /** @type {Store} */
  const store = {
    entries,
    myCids,
    dropped,
    writer,
    onChange,
    isStopped: () => stopped,
    myDid,
    now,
    onError,
  };

  const watcher = (watch ?? watchGames)({
    myDid,
    onChange: (gameId, change) => handleChange(store, gameId, change),
    onError: (gameId, error) => handleError(store, gameId, error),
    onReconnect,
  });

  return {
    /** @returns {OnlineGame[]} every game seen this session, including ended ones */
    list: () => [...entries.values()].map(view),

    /** @param {string} gameId @returns {OnlineGame | undefined} */
    get(gameId) {
      const entry = entries.get(gameId);
      return entry && view(entry);
    },

    /**
     * #65: both sides' time in a timed game, worked out from the two records (ADR 0016). Once the
     * game has ended the clocks stop at the last move. Call it on every tick of the UI's timer.
     *
     * @param {string} gameId
     * @returns {import('../../atproto/clock.js').ClockState | null} null for an untimed game
     */
    clock(gameId) {
      const entry = entries.get(gameId);
      return entry ? clockOf(entry, now()) : null;
    },

    /**
     * Plays my move in a game: shows it at once, then writes it to my record. On a failed write
     * the move is taken back and `error` is set; on StaleRecord the newer record arrives from
     * watchGames.
     *
     * @param {string} gameId
     * @param {string} uci e.g. "e2e4" or "e7e8q"
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    move: (gameId, uci) => playMove(store, gameId, uci),

    /**
     * Resigns a game that is in play (my turn or theirs): writes my record as ended by
     * resignation (a loss). On a failed write the game stays in play and `error` is not set, as
     * that is for failed moves. `code` is the error code of a failed write.
     *
     * The write carries the agreed position, so a move the opponent rejected is left out and a
     * reply of theirs that my record has not caught up with is included.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string, code?: string }>}
     */
    resign: (gameId) => resignGame(store, gameId),

    /**
     * #178: ends a timed game once a side has run out of time (clock() gives `flagged`, tolerance
     * included). Writes my record as ended by timeout with the agreed position: a win if the
     * opponent ran out, a loss if I did. The opponent's client checks a win against the clocks.
     * Call it when clock() first reports `flagged`; it does nothing in an untimed game, before
     * anyone runs out, or once the game has ended.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    claimTimeout: (gameId) => claimTimeout(store, gameId, now()),

    /**
     * Invites a player to a new game: writes the invitation to my repo, then watches it, so the
     * game appears with phase `waiting` until they accept. Used for any new game, rematches
     * included.
     *
     * @param {string} opponentDid
     * @param {PlayerColor} color my color
     * @param {{ initialMs: number, incrementMs: number }} [clock] omit for an untimed game
     * @returns {Promise<{ ok: true, gameId: string, link: string } | { ok: false, error: string }>}
     *   `link` is the invite link to share; on failure nothing is watched.
     */
    sendInvite: (opponentDid, color, clock) =>
      sendInvite({ writer, watcher }, { opponent: opponentDid, color, clock }),

    /**
     * #225: cancels my invite that nobody accepted yet: deletes my record and drops the game. On
     * failure the invite stays, with any acceptance that arrived meanwhile.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string, code?: string }>}
     */
    cancelInvite: (gameId) => cancelInvite(store, gameId),

    /**
     * #116: offers a draw in a game that is going on. The opponent accepts, or declines by moving.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    offerDraw: (gameId) => drawAction(store, gameId, 'offer'),

    /**
     * #116: accepts the opponent's standing draw offer, which ends the game as a draw.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    acceptDraw: (gameId) => drawAction(store, gameId, 'accept'),

    /** Watches a game started in this tab, given my record's AT-URI (after createInvite or acceptInvite). */
    add: (/** @type {string} */ myRecordUri) => watcher.add(myRecordUri),

    /** Stops watching; call on sign-out. */
    stop() {
      stopped = true;
      watcher.stop();
    },
  };
}

/**
 * Writes an invitation and watches it; split out of createOnlineGames to keep that short.
 *
 * @param {{ writer: Writer, watcher: { add: (uri: string) => void } }} ctx
 * @param {{ opponent: string, color: PlayerColor, clock?: { initialMs: number, incrementMs: number } }} terms
 * @returns {Promise<{ ok: true, gameId: string, link: string } | { ok: false, error: string }>}
 */
async function sendInvite({ writer, watcher }, terms) {
  try {
    const { uri, link } = await writer.createInvite(terms);
    watcher.add(uri);
    return { ok: true, gameId: uri, link };
  } catch (error) {
    return { ok: false, error: asCodedError(error).message };
  }
}

/**
 * What the module-level helpers below need from a store.
 *
 * @typedef {{ entries: Map<string, Entry>, myCids: Set<string>, dropped: Set<string>, writer: Writer,
 *   onChange: (gameId: string, kind: 'moved' | 'updated') => void, isStopped: () => boolean,
 *   myDid: string, now: () => number, onError: (gameId: string | null, error: CodedError) => void }} Store
 *   `onError` is the caller's; handleError() decides what reaches it.
 */

/**
 * Every watchGames change carries the whole game, so both records are reconciled each time.
 *
 * @param {Store} store
 * @param {string} gameId
 * @param {import('../../atproto/watchGames.js').Change} change
 */
function handleChange(store, gameId, { game, rejection }) {
  const { entries, myCids, dropped, myDid, writer, now, onChange } = store;
  if (dropped.has(gameId)) {
    return;
  }
  const entry = entries.get(gameId) ?? createEntry(game);
  entries.set(gameId, entry);
  if (!myCids.has(game.myRecord.cid)) {
    myCids.add(game.myRecord.cid);
    setMine(entry, game.myRecord);
  }
  // Set before refereeing: a rejected game end of mine doesn't count, so their record is
  // refereed against my record without it.
  const endWasRejected = isRejectedEnd(entry);
  if (rejection?.value.subject.cid === entry.mine.cid) {
    entry.rejection = rejection;
  }
  // Their record already seen while my end stood got no real check (my game was over), so it is
  // refereed again now that the end is rejected.
  const again = !endWasRejected && isRejectedEnd(entry);
  const kind = game.opponentRecord
    ? referee(
        { myDid, writer, onError: (id, error) => handleError(store, id, error), now },
        entry,
        game.opponentRecord,
        again,
      )
    : 'updated';
  onChange(gameId, kind);
}

/**
 * Passes errors on, except that my deleted invite is dropped: cancelled in another tab, or here
 * when the delete event arrives before the write's response (#225).
 *
 * @param {Store} store
 * @param {string | null} gameId
 * @param {CodedError} error
 */
function handleError(store, gameId, error) {
  const { entries, dropped } = store;
  if (gameId !== null && dropped.has(gameId)) {
    return;
  }
  const entry = gameId === null ? undefined : entries.get(gameId);
  const deleted = error.code === 'RecordNotFound' && error.uri === gameId;
  if (entry && deleted && (entry.cancelling || isOpenInvite(entry))) {
    drop(store, entry.gameId);
    return;
  }
  store.onError(gameId, error);
}

/**
 * Plays my move; see move() in createOnlineGames.
 *
 * @param {Store} store
 * @param {string} gameId
 * @param {string} uci
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
async function playMove(store, gameId, uci) {
  const entry = store.entries.get(gameId);
  // While a resign is being written, a move would be based on the same `mine` and go stale.
  if (entry?.resigning) {
    return { ok: false, error: 'You are resigning this game' };
  }
  if (!entry || phase(entry) !== 'myTurn') {
    return { ok: false, error: 'It is not your move' };
  }
  const at = store.now();
  const theirValue = entry.opponent?.value ?? null;
  // #178: from my record as agreed, so a rejected move of mine doesn't stop my clock.
  const mine = agreedMine(entry).value;
  // No move once my clock reads 0, though the opponent waits for the tolerance before claiming:
  // a move made in it could cross their timeout claim, and each side would reject the other's.
  const times = clockState(mine, theirValue, at);
  if (times && times.running === mine.color && times[mine.color] === 0) {
    return { ok: false, error: 'You ran out of time' };
  }
  const next = appendMove(settled(entry).pgn, uci);
  if (!next.ok) {
    return next;
  }
  // #65: a timed move carries my time left plus the increment, stamped now.
  const clock = nextClock(mine, theirValue, at);
  return writeMine(
    store,
    gameId,
    entry,
    next.value,
    () => store.writer.postMove(entry.mine, clock ? { ...next.value, clock } : next.value),
    clock,
  );
}

/**
 * Resigns a game; see resign() in createOnlineGames.
 *
 * @param {Store} store
 * @param {string} gameId
 * @returns {Promise<{ ok: true } | { ok: false, error: string, code?: string }>}
 */
async function resignGame(store, gameId) {
  const entry = store.entries.get(gameId);
  if (!entry || !canResign(entry)) {
    return { ok: false, error: 'This game cannot be resigned now' };
  }
  entry.resigning = true;
  store.onChange(gameId, 'updated'); // lets the UI disable Resign during the write
  let result;
  try {
    const position = settled(entry);
    const record = await store.writer.resign(entry.mine, position);
    store.myCids.add(record.cid);
    entry.mine = record;
    entry.minePosition = position;
    clearOldRejection(entry); // the new record replaces the rejected one (compare setMine)
    result = /** @type {const} */ ({ ok: true });
  } catch (error) {
    const coded = asCodedError(error);
    result = { ok: /** @type {const} */ (false), error: coded.message, code: coded.code };
  }
  entry.resigning = false;
  if (!store.isStopped()) {
    store.onChange(gameId, 'updated');
  }
  return result;
}

/**
 * #225: deletes my open invite and drops the game; see cancelInvite() in createOnlineGames.
 *
 * @param {Store} store
 * @param {string} gameId
 * @returns {Promise<{ ok: true } | { ok: false, error: string, code?: string }>}
 */
async function cancelInvite(store, gameId) {
  const entry = store.entries.get(gameId);
  if (!entry || !canCancel(entry)) {
    return { ok: false, error: 'This invite cannot be cancelled now' };
  }
  entry.cancelling = true;
  store.onChange(gameId, 'updated'); // lets the UI take the button away during the write
  try {
    await store.writer.cancelInvite(entry.mine);
  } catch (error) {
    entry.cancelling = false;
    // If the stream already reported the delete, only the write's response was lost.
    if (!store.dropped.has(gameId)) {
      if (!store.isStopped()) {
        store.onChange(gameId, 'updated');
      }
      const coded = asCodedError(error);
      return { ok: false, error: coded.message, code: coded.code };
    }
  }
  drop(store, gameId);
  return { ok: true };
}

/**
 * Removes a cancelled invite (#225), once.
 *
 * @param {Store} store
 * @param {string} gameId
 */
function drop(store, gameId) {
  if (store.dropped.has(gameId)) {
    return;
  }
  store.dropped.add(gameId);
  store.entries.delete(gameId);
  if (!store.isStopped()) {
    store.onChange(gameId, 'updated');
  }
}

/**
 * Writes to my record while showing `position` as pending. Until the write finishes the game is
 * 'sending', so no second write (a move, an offer, a double-click) can start on the same record.
 * On a failed write `entry.error` is set.
 *
 * @param {Store} store
 * @param {string} gameId
 * @param {Entry} entry
 * @param {Position} position - What my record will hold once written.
 * @param {() => Promise<FetchedRecord>} write
 * @param {import('../../atproto/records.js').Clock} [clock] the clock a move writes, which the
 *   clocks show while it is saved
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
async function writeMine(store, gameId, entry, position, write, clock) {
  entry.pending = position;
  entry.pendingClock = clock ?? null;
  entry.error = null;
  store.onChange(gameId, 'updated');
  try {
    const record = await write();
    store.myCids.add(record.cid);
    entry.mine = record;
    entry.minePosition = position;
    clearOldRejection(entry);
  } catch (error) {
    entry.error = asCodedError(error);
  }
  entry.pending = null;
  entry.pendingClock = null;
  if (!store.isStopped()) {
    store.onChange(gameId, 'updated');
  }
  return entry.error ? { ok: false, error: entry.error.message } : { ok: true };
}

/**
 * #116: writes a draw offer or acceptance to my record, with the agreed game so my record keeps up
 * with the opponent's latest move. Both need a game that is going on and no write in progress; an
 * acceptance also needs the opponent's standing offer.
 *
 * @param {Store} store
 * @param {string} gameId
 * @param {'offer' | 'accept'} action
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
function drawAction(store, gameId, action) {
  const entry = store.entries.get(gameId);
  const now = entry && phase(entry);
  if (!entry || entry.resigning || (now !== 'myTurn' && now !== 'theirTurn')) {
    const error =
      now === 'sending' || entry?.resigning
        ? 'Still saving the last change'
        : 'The game is not going on';
    return Promise.resolve({ ok: false, error });
  }
  if (action === 'accept' && !view(entry).drawOffered) {
    return Promise.resolve({ ok: false, error: 'There is no draw offer to accept' });
  }
  const position = settled(entry);
  if (
    action === 'offer' &&
    entry.mine.value.status === 'drawOffered' &&
    entry.minePosition?.pgn === position.pgn
  ) {
    return Promise.resolve({ ok: true }); // my offer already stands
  }
  const write = action === 'offer' ? store.writer.offerDraw : store.writer.acceptDraw;
  return writeMine(store, gameId, entry, position, () => write(entry.mine, position));
}

/**
 * #178: writes the timeout; see claimTimeout() in createOnlineGames.
 *
 * @param {Store} store
 * @param {string} gameId
 * @param {number} at milliseconds since the epoch
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
function claimTimeout(store, gameId, at) {
  const entry = store.entries.get(gameId);
  if (!entry || !canResign(entry)) {
    return Promise.resolve({ ok: false, error: 'The game is not going on' });
  }
  const mine = agreedMine(entry).value;
  const flagged = clockState(mine, entry.opponent?.value ?? null, at)?.flagged;
  if (!flagged) {
    return Promise.resolve({ ok: false, error: 'Nobody has run out of time' });
  }
  const position = settled(entry);
  const end = {
    ...agreedFields(entry),
    status: /** @type {const} */ ('ended'),
    termination: 'timeout',
    result: /** @type {GameResult} */ (flagged === mine.color ? 'loss' : 'win'),
  };
  return writeMine(store, gameId, entry, position, () => store.writer.updateGame(entry.mine, end));
}

/**
 * Referees a new opponent version once. A bad one gets a reject record and leaves the agreed
 * position alone; one that names another player is reported but not rejected, since it is not
 * part of this game.
 *
 * @param {{ myDid: string, writer: Writer, onError: (gameId: string, error: CodedError) => void,
 *   now: () => number }} ctx
 * @param {Entry} entry
 * @param {FetchedRecord} record
 * @param {boolean} [again] referee it even if it was refereed before
 * @returns {'moved' | 'updated'} `moved` if it added a move that passed
 */
function referee({ myDid, writer, onError, now }, entry, record, again = false) {
  const seen = record.cid === entry.opponent?.cid || entry.judged.has(record.cid);
  if (seen && !again) {
    return 'updated';
  }
  entry.judged.add(record.cid);
  const { value } = record;
  if (value.opponent !== myDid || value.color === entry.mine.value.color) {
    const message = `${record.uri} is not the other side of this game`;
    onError(entry.gameId, codedError('InvalidRecord', message, { uri: record.uri }));
    return 'updated';
  }
  // respondToOpponent returns none for a record still one move behind mine (waiting for a reply).
  const response = respondToOpponent(agreedMine(entry), record, now());
  // #65: a new move's clock must add up (ADR 0016). Only a move is checked: a resign or draw
  // offer keeps the old movedAt. With no earlier accepted record (e.g. on page load) there is
  // nothing to check it against. respondToOpponent compares with my record, so a draw offer
  // made on my turn also counts as their move; it re-sends the move I already checked, so it is
  // skipped here, or its clock would be expected to gain the increment twice.
  const newMove = response.type === 'move' && entry.opponent?.value.pgn !== value.pgn;
  const badClock =
    newMove && entry.opponent
      ? clockError(entry.opponent.value, value, agreedMine(entry).value, now())
      : changedClockInClaim(entry, value, response);
  const refusal =
    response.type === 'reject'
      ? { reason: response.reason, message: response.message }
      : badClock && { reason: /** @type {const} */ ('badClock'), message: badClock };
  if (refusal) {
    entry.refused = refusal.reason;
    writer
      .reject(record, refusal.reason, refusal.message.slice(0, MAX_MESSAGE_LENGTH))
      .catch((error) => {
        entry.judged.delete(record.cid); // retry when the record is next reported
        onError(entry.gameId, asCodedError(error));
      });
    return 'updated';
  }
  entry.opponent = record;
  entry.refused = null;
  if (response.type === 'end' || (response.type === 'move' && response.end)) {
    writeEnd({ writer, onError }, entry, response);
  }
  if (response.type !== 'move') {
    return 'updated';
  }
  entry.theirs = { pgn: response.pgn, state: response.state };
  return 'moved';
}

/**
 * #178: a timeout win they claim that adds no move to their record I last accepted must keep that
 * record's clock (a conceded loss needs no check). Otherwise a backdated `movedAt` would make my clock look run out (clockState() starts it
 * from their `movedAt`). A claim with a new move is checked by clockError() instead.
 *
 * @param {Entry} entry
 * @param {Record<string, any>} value their new record's value
 * @param {import('../../atproto/respond.js').Response} response
 * @returns {string | null} why the claim's clock is refused, or null
 */
function changedClockInClaim(entry, value, response) {
  const end =
    response.type === 'end' ? response.fields : response.type === 'move' ? response.end : null;
  const before = entry.opponent?.value;
  // A conceded loss needs no check, like a resignation.
  if (
    end?.termination !== 'timeout' ||
    end.result !== 'loss' ||
    !before ||
    before.pgn !== value.pgn
  ) {
    return null;
  }
  const keys = ['initialMs', 'incrementMs', 'remainingMs', 'movedAt'];
  return keys.every((key) => before.clock?.[key] === value.clock?.[key])
    ? null
    : 'Their timeout claim changed the clock of their last move';
}

/**
 * #118: the opponent's record ended the game (their mating move, a resignation, an accepted
 * draw or a timeout), so my record says so too. Both records then agree, and the game counts as confirmed.
 *
 * @param {{ writer: Writer, onError: (gameId: string, error: CodedError) => void }} ctx
 * @param {Entry} entry
 * @param {Extract<import('../../atproto/respond.js').Response, { type: 'move' | 'end' }>} response
 */
function writeEnd({ writer, onError }, entry, response) {
  if (entry.mine.value.status === 'ended' && !isRejectedEnd(entry)) {
    return;
  }
  // A timeout (#178) or resignation after their move isn't on the board, so postMove() would not
  // write it.
  const offBoard =
    response.type === 'move' &&
    ['timeout', 'resignation'].includes(response.end?.termination ?? '');
  const write =
    response.type === 'end'
      ? writer.updateGame(entry.mine, { ...agreedFields(entry), ...response.fields })
      : offBoard
        ? writer.updateGame(entry.mine, {
            pgn: response.pgn,
            fen: GameStatetoFEN(response.state),
            ...response.end,
          })
        : writer.postMove(entry.mine, { pgn: response.pgn, state: response.state });
  write.catch((error) => onError(entry.gameId, asCodedError(error)));
}

/**
 * The clocks of a game at `at`, stopped at the last move once the game has ended.
 *
 * @param {Entry} entry
 * @param {number} at
 */
function clockOf(entry, at) {
  const agreed = agreedMine(entry).value;
  // While my move is saved, the clocks already show the time it carries.
  const mine =
    entry.pending && entry.pendingClock
      ? { ...agreed, fen: GameStatetoFEN(entry.pending.state), clock: entry.pendingClock }
      : agreed;
  const theirs = entry.opponent?.value ?? null;
  const current = phase(entry);
  if (current !== 'ended') {
    return clockState(mine, theirs, at);
  }
  const movedAts = [mine.clock?.movedAt, theirs?.clock?.movedAt].filter(Boolean);
  const lastMove = Math.max(0, ...movedAts.map((time) => Date.parse(/** @type {string} */ (time))));
  const state = clockState(mine, theirs, lastMove);
  if (!state) {
    return null;
  }
  // #178: the side that ran out shows 0:00, not its time when the last move was made.
  const ended = outcome(entry, (entry.pending ?? settled(entry)).state);
  const loser =
    ended?.termination === 'timeout' && ended.result !== 'draw'
      ? ended.result === 'loss'
        ? mine.color
        : mine.color === 'white'
          ? 'black'
          : 'white'
      : null;
  return { ...state, ...(loser && { [loser]: 0 }), running: null, flagged: null };
}

/**
 * A new game. `minePosition` is filled by setMine(), as the record's CID is not seen yet.
 *
 * @param {import('../../atproto/watchGames.js').GameSnapshot} game
 * @returns {Entry}
 */
function createEntry({ gameId, opponentDid, myRecord }) {
  return {
    gameId,
    opponentDid,
    mine: myRecord,
    minePosition: null,
    opponent: null,
    theirs: null,
    pending: null,
    pendingClock: null,
    rejection: null,
    refused: null,
    judged: new Set(),
    error: null,
    resigning: false,
    cancelling: false,
  };
}

/**
 * A new version of my record replaces the old one; rejections of the old one no longer apply.
 *
 * @param {Entry} entry
 * @param {FetchedRecord} record
 */
function setMine(entry, record) {
  const replayed = replayPGN(record.value.pgn);
  entry.mine = record;
  entry.minePosition = replayed.ok ? { pgn: record.value.pgn, state: replayed.value } : null;
  entry.rejection = null;
}

/**
 * The history both players agree on: the longer of my record and the opponent's last accepted
 * one. My record does not count while the opponent rejects it, so I can play another move.
 *
 * @param {Entry} entry
 * @returns {Position}
 */
function settled(entry) {
  // A rejected game end keeps its moves: my client only writes an end at the settled position.
  const mine = entry.rejection && !isRejectedEnd(entry) ? null : entry.minePosition;
  const theirs = entry.theirs;
  if (!mine || !theirs) {
    return mine ?? theirs ?? START;
  }
  return theirs.state.moveHistory.length > mine.state.moveHistory.length ? theirs : mine;
}

/**
 * How the game ended from my side: my own `ended` record, else the opponent's (refereed), else
 * the engine's verdict on the board. Null while the game goes on.
 *
 * @param {Entry} entry
 * @param {GameState} state
 */
function outcome(entry, state) {
  const mine = entry.mine.value;
  if (mine.status === 'ended' && !entry.rejection) {
    return { termination: mine.termination, result: mine.result };
  }
  const theirs = entry.opponent && endFieldsFromOpponent(entry.opponent.value);
  if (theirs) {
    return { termination: theirs.termination, result: theirs.result };
  }
  const ended = gameEndFields(state, mine.color);
  return ended && { termination: ended.termination, result: ended.result };
}

/**
 * After my write, a rejection of an older version of my record no longer applies. A rejection of
 * the new version stays: its echo and the rejection can arrive before the write's response.
 *
 * @param {Entry} entry
 */
function clearOldRejection(entry) {
  if (entry.rejection?.value.subject.cid !== entry.mine.cid) {
    entry.rejection = null;
  }
}

/**
 * Whether the opponent rejected my record that ends the game (e.g. my resignation). The game then
 * goes on as if I had not ended it, like a rejected move.
 *
 * @param {Entry} entry
 */
function isRejectedEnd(entry) {
  return entry.rejection !== null && entry.mine.value.status === 'ended';
}

/**
 * Whether the opponent rejected a move of mine: my record holds more moves than the agreed game.
 *
 * @param {Entry} entry
 */
function isRejectedMove(entry) {
  const moves = entry.minePosition?.state.moveHistory.length ?? 0;
  return entry.rejection !== null && moves > settled(entry).state.moveHistory.length;
}

/**
 * My record as the opponent last accepted it, for the referee and the clocks (#178). A game end
 * they rejected is taken off; it keeps its moves, as my client only writes an end at the agreed
 * game. A move they rejected is taken back: the agreed game, and my clock from before the move,
 * so it runs again from their last move. Without this, my record's extra move would make it look
 * like their turn: their clock would run instead of mine, and their timeout claim would be
 * rejected as leaving out my move.
 *
 * @param {Entry} entry
 * @returns {FetchedRecord}
 */
function agreedMine(entry) {
  if (!entry.rejection) {
    return entry.mine;
  }
  const value = { ...entry.mine.value, status: 'active' };
  delete value.termination;
  delete value.result;
  if (isRejectedMove(entry)) {
    Object.assign(value, agreedFields(entry));
  }
  return { ...entry.mine, value };
}

/**
 * The agreed game (`pgn` and `fen`) to write with a game end, and my clock from before a move
 * the opponent rejected, so the end doesn't carry that move or its clock.
 *
 * @param {Entry} entry
 */
function agreedFields(entry) {
  const position = settled(entry);
  const fields = { pgn: position.pgn, fen: GameStatetoFEN(position.state) };
  const clock = isRejectedMove(entry)
    ? clockBeforeMove(entry.mine.value, entry.opponent?.value ?? null)
    : undefined;
  return clock ? { ...fields, clock } : fields;
}

/** @param {Entry} entry @returns {Phase} */
function phase(entry) {
  const position = entry.pending ?? settled(entry);
  if (outcome(entry, position.state)) {
    return 'ended';
  }
  if (!entry.opponent) {
    return 'waiting';
  }
  if (entry.pending) {
    return 'sending';
  }
  return position.state.currentTurn === entry.mine.value.color[0] ? 'myTurn' : 'theirTurn';
}

/**
 * Resign needs a game in play (my turn or theirs) and no resign being written.
 *
 * @param {Entry} entry
 */
function canResign(entry) {
  const current = phase(entry);
  return (current === 'myTurn' || current === 'theirTurn') && !entry.resigning;
}

/**
 * My invitation, not accepted yet (#225). `waiting` alone isn't enough: it also covers an invite I
 * accepted whose record isn't read yet, and an opponent record I refused.
 *
 * @param {Entry} entry
 */
function isOpenInvite(entry) {
  return (
    phase(entry) === 'waiting' &&
    entry.mine.uri === entry.gameId &&
    entry.mine.value.pgn === '' &&
    !entry.refused
  );
}

/**
 * Cancelling needs my open invite and no cancel being written.
 *
 * @param {Entry} entry
 */
function canCancel(entry) {
  return isOpenInvite(entry) && !entry.cancelling;
}

/**
 * The time control of my record's clock, which decides whether the game is timed (ADR 0016).
 *
 * @param {import('../../atproto/records.js').Clock | undefined} clock
 */
function timeControlOf(clock) {
  return clock ? { initialMs: clock.initialMs, incrementMs: clock.incrementMs } : null;
}

/** @param {Entry} entry @returns {OnlineGame} */
function view(entry) {
  const position = entry.pending ?? settled(entry);
  const rejection = entry.rejection?.value;
  return {
    gameId: entry.gameId,
    opponentDid: entry.opponentDid,
    myColor: entry.mine.value.color,
    pgn: position.pgn,
    phase: phase(entry),
    outcome: outcome(entry, position.state),
    drawOffered:
      entry.opponent !== null &&
      drawState(entry.mine.value, entry.opponent.value) === 'theyOffered',
    canResign: canResign(entry),
    canCancel: canCancel(entry),
    openInvite: isOpenInvite(entry),
    rejection: rejection ? { reason: rejection.reason, message: rejection.message } : null,
    refused: entry.refused,
    error: entry.error,
    timeControl: timeControlOf(entry.mine.value.clock),
  };
}
