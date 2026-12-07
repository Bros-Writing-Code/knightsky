// @ts-check
/**
 * onlineGames.js — the signed-in player's online games, ready for the board.
 *
 * watchGames reports records but knows no chess; the engine knows chess but no records. This
 * module joins them: it has respondToOpponent() referee every opponent record, writes reject
 * records for bad ones, and writes the player's moves. See docs/adr/0010-online-games-store.md.
 */
import { codedError, asCodedError } from '../../atproto/pds.js';
import { drawState, endFieldsFromOpponent, gameEndFields } from '../../atproto/records.js';
import { respondToOpponent } from '../../atproto/respond.js';
import { watchGames } from '../../atproto/watchGames.js';
import { appendMove, replayPGN } from '../../engine/index.js';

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
 *   'postMove' | 'updateGame' | 'offerDraw' | 'acceptDraw' | 'reject'>} Writer
 * @typedef {'waiting' | 'myTurn' | 'theirTurn' | 'sending' | 'ended'} Phase
 *   waiting: the invitation is not accepted yet; sending: my move is being written.
 * @typedef {{
 *   gameId: string,
 *   opponentDid: string,
 *   myColor: PlayerColor,
 *   pgn: string,
 *   phase: Phase,
 *   outcome: { termination: string, result: GameResult } | null,
 *   drawOffered: boolean,
 *   rejection: { reason: string, message?: string } | null,
 *   refused: RejectReason | null,
 *   error: CodedError | null,
 * }} OnlineGame What the UI shows. `rejection` is the opponent's rejection of my current move;
 *   `refused` is my rejection of their latest record; `error` is a failed write of my move.
 * @typedef {{
 *   gameId: string,
 *   opponentDid: string,
 *   mine: FetchedRecord,
 *   minePosition: Position | null,
 *   opponent: FetchedRecord | null,
 *   theirs: Position | null,
 *   pending: Position | null,
 *   rejection: FetchedRecord | null,
 *   refused: RejectReason | null,
 *   judged: Set<string>,
 *   error: CodedError | null,
 * }} Entry `mine` is my latest record, including writes the stream has not echoed yet;
 *   `opponent`/`theirs` the latest opponent record that passed the referee; `judged` the CIDs of
 *   opponent versions refereed this session, so each bad version gets one reject record.
 */

/**
 * Watches every ongoing game of `myDid` and keeps each one's agreed position.
 *
 * - onChange(gameId, kind): a game changed. `kind` is `moved` when the opponent made a move that
 *   passed the referee, otherwise `updated`. Read the game with get().
 * - onError(gameId | null, error): watchGames errors, a failed reject write, or an opponent record
 *   that names another player. Watching continues.
 *
 * @param {{
 *   myDid: string,
 *   writer: Writer,
 *   onChange: (gameId: string, kind: 'moved' | 'updated') => void,
 *   onError: (gameId: string | null, error: CodedError) => void,
 *   watch?: typeof watchGames,
 * }} options `watch` is replaceable for tests.
 */
export function createOnlineGames({ myDid, writer, onChange, onError, watch = watchGames }) {
  /** @type {Map<string, Entry>} */
  const entries = new Map();
  /**
   * Every version of my records seen or written. A snapshot can carry an older version than one I
   * just wrote, or echo my own write; only an unseen CID is news (a write from another tab).
   */
  const myCids = new Set();
  let stopped = false;

  const watcher = watch({ myDid, onChange: handleChange, onError });

  /**
   * Every watchGames change carries the whole game, so both records are reconciled each time.
   *
   * @param {string} gameId
   * @param {import('../../atproto/watchGames.js').Change} change
   */
  function handleChange(gameId, { game, rejection }) {
    const entry = entries.get(gameId) ?? createEntry(game);
    entries.set(gameId, entry);
    if (!myCids.has(game.myRecord.cid)) {
      myCids.add(game.myRecord.cid);
      setMine(entry, game.myRecord);
    }
    const kind = game.opponentRecord
      ? referee({ myDid, writer, onError }, entry, game.opponentRecord)
      : 'updated';
    if (rejection?.value.subject.cid === entry.mine.cid) {
      entry.rejection = rejection;
    }
    onChange(gameId, kind);
  }

  return {
    /** @returns {OnlineGame[]} every game seen this session, including ended ones */
    list: () => [...entries.values()].map(view),

    /** @param {string} gameId @returns {OnlineGame | undefined} */
    get(gameId) {
      const entry = entries.get(gameId);
      return entry && view(entry);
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
    async move(gameId, uci) {
      const entry = entries.get(gameId);
      if (!entry || phase(entry) !== 'myTurn') {
        return { ok: false, error: 'It is not your move' };
      }
      const next = appendMove(settled(entry).pgn, uci);
      if (!next.ok) {
        return next;
      }
      entry.pending = next.value;
      entry.error = null;
      onChange(gameId, 'updated');
      try {
        const record = await writer.postMove(entry.mine, next.value);
        myCids.add(record.cid);
        entry.mine = record;
        entry.minePosition = next.value;
        entry.rejection = null;
      } catch (error) {
        entry.error = asCodedError(error);
      }
      entry.pending = null;
      if (!stopped) {
        onChange(gameId, 'updated');
      }
      return entry.error ? { ok: false, error: entry.error.message } : { ok: true };
    },

    /**
     * #116: offers a draw in a game that is going on. The opponent accepts, or declines by moving.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    offerDraw: (gameId) => drawAction({ entries, myCids, writer, onChange }, gameId, 'offer'),

    /**
     * #116: accepts the opponent's standing draw offer, which ends the game as a draw.
     *
     * @param {string} gameId
     * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    acceptDraw: (gameId) => drawAction({ entries, myCids, writer, onChange }, gameId, 'accept'),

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
 * #116: writes a draw offer or acceptance to my record, with the agreed game so my record keeps up
 * with the opponent's latest move. An offer needs a game that is going on; an acceptance needs
 * the opponent's standing offer.
 *
 * @param {{ entries: Map<string, Entry>, myCids: Set<string>, writer: Writer,
 *   onChange: (gameId: string, kind: 'moved' | 'updated') => void }} ctx
 * @param {string} gameId
 * @param {'offer' | 'accept'} action
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
async function drawAction({ entries, myCids, writer, onChange }, gameId, action) {
  const entry = entries.get(gameId);
  if (!entry) {
    return { ok: false, error: 'No such game' };
  }
  if (action === 'offer' && !['myTurn', 'theirTurn'].includes(phase(entry))) {
    return { ok: false, error: 'The game is not going on' };
  }
  if (action === 'accept' && !view(entry).drawOffered) {
    return { ok: false, error: 'There is no draw offer to accept' };
  }
  try {
    const write = action === 'offer' ? writer.offerDraw : writer.acceptDraw;
    const record = await write(entry.mine, settled(entry));
    myCids.add(record.cid);
    setMine(entry, record);
  } catch (error) {
    return { ok: false, error: asCodedError(error).message };
  }
  onChange(gameId, 'updated');
  return { ok: true };
}

/**
 * Referees a new opponent version once. A bad one gets a reject record and leaves the agreed
 * position alone; one that names another player is reported but not rejected, since it is not
 * part of this game.
 *
 * @param {{ myDid: string, writer: Writer, onError: (gameId: string, error: CodedError) => void }} ctx
 * @param {Entry} entry
 * @param {FetchedRecord} record
 * @returns {'moved' | 'updated'} `moved` if it added a move that passed
 */
function referee({ myDid, writer, onError }, entry, record) {
  if (record.cid === entry.opponent?.cid || entry.judged.has(record.cid)) {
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
  const response = respondToOpponent(entry.mine, record);
  if (response.type === 'reject') {
    entry.refused = response.reason;
    writer
      .reject(record, response.reason, response.message.slice(0, MAX_MESSAGE_LENGTH))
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
 * #118: the opponent's record ended the game (their mating move, a resignation or an accepted
 * draw), so my record says so too. Both records then agree, and the game counts as confirmed.
 *
 * @param {{ writer: Writer, onError: (gameId: string, error: CodedError) => void }} ctx
 * @param {Entry} entry
 * @param {Extract<import('../../atproto/respond.js').Response, { type: 'move' | 'end' }>} response
 */
function writeEnd({ writer, onError }, entry, response) {
  if (entry.mine.value.status === 'ended') {
    return;
  }
  const write =
    response.type === 'end'
      ? writer.updateGame(entry.mine, response.fields)
      : writer.postMove(entry.mine, { pgn: response.pgn, state: response.state });
  write.catch((error) => onError(entry.gameId, asCodedError(error)));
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
    rejection: null,
    refused: null,
    judged: new Set(),
    error: null,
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
  const mine = entry.rejection ? null : entry.minePosition;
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
  if (mine.status === 'ended') {
    return { termination: mine.termination, result: mine.result };
  }
  const theirs = entry.opponent && endFieldsFromOpponent(entry.opponent.value);
  if (theirs) {
    return { termination: theirs.termination, result: theirs.result };
  }
  const ended = gameEndFields(state, mine.color);
  return ended && { termination: ended.termination, result: ended.result };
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
    rejection: rejection ? { reason: rejection.reason, message: rejection.message } : null,
    refused: entry.refused,
    error: entry.error,
  };
}
