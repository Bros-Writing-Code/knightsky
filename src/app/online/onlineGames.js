// @ts-check
/**
 * onlineGames.js — the signed-in player's online games, ready for the board.
 *
 * watchGames reports records but knows no chess; the engine knows chess but no records. This
 * module joins them: it referees every opponent record, writes reject records for bad ones, and
 * writes the player's moves. See docs/adr/0010-online-games-store.md.
 */
import { codedError, asCodedError } from '../../atproto/pds.js';
import { gameEndFields } from '../../atproto/records.js';
import { watchGames } from '../../atproto/watchGames.js';
import { appendMove, replayPGN } from '../../engine/index.js';
import { judgeOpponentRecord } from './referee.js';

/** The lexicon caps a reject message at 200 graphemes; engine errors quote untrusted SAN. */
const MAX_MESSAGE_LENGTH = 200;
const OPPOSITE_RESULT = { win: 'loss', loss: 'win', draw: 'draw' };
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
 * @typedef {import('./referee.js').Position} Position
 * @typedef {Pick<ReturnType<typeof import('../../atproto/records.js').createRecordWriter>,
 *   'postMove' | 'reject' | 'resign'>} Writer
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
 *   canResign: boolean,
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
 *   resigning: boolean,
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
      // While a resign is being written, a move would be based on the same `mine` and go stale.
      if (entry?.resigning) {
        return { ok: false, error: 'You are resigning this game' };
      }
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
    async resign(gameId) {
      const entry = entries.get(gameId);
      if (!entry || !canResign(entry)) {
        return { ok: false, error: 'This game cannot be resigned now' };
      }
      entry.resigning = true;
      onChange(gameId, 'updated'); // lets the UI disable Resign during the write
      let result;
      try {
        const position = settled(entry);
        const record = await writer.resign(entry.mine, position);
        myCids.add(record.cid);
        entry.mine = record;
        entry.minePosition = position;
        entry.rejection = null; // the new record replaces the rejected one (compare setMine)
        result = /** @type {const} */ ({ ok: true });
      } catch (error) {
        const coded = asCodedError(error);
        result = { ok: /** @type {const} */ (false), error: coded.message, code: coded.code };
      }
      entry.resigning = false;
      if (!stopped) {
        onChange(gameId, 'updated');
      }
      return result;
    },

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
  const me = { myColor: entry.mine.value.color, myStatus: entry.mine.value.status };
  const verdict = judgeOpponentRecord(settled(entry), me, value);
  if (!verdict.ok) {
    entry.refused = verdict.reason;
    writer
      .reject(record, verdict.reason, verdict.message.slice(0, MAX_MESSAGE_LENGTH))
      .catch((error) => {
        entry.judged.delete(record.cid); // retry when the record is next reported
        onError(entry.gameId, asCodedError(error));
      });
    return 'updated';
  }
  entry.opponent = record;
  entry.theirs = verdict.position;
  entry.refused = null;
  return verdict.moved ? 'moved' : 'updated';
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
    resigning: false,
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
  const theirs = entry.opponent?.value;
  if (theirs?.status === 'ended') {
    return { termination: theirs.termination, result: OPPOSITE_RESULT[theirs.result] };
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

/**
 * Resign needs a game in play (my turn or theirs) and no resign being written.
 *
 * @param {Entry} entry
 */
function canResign(entry) {
  const current = phase(entry);
  return (current === 'myTurn' || current === 'theirTurn') && !entry.resigning;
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
    drawOffered: entry.opponent?.value.status === 'drawOffered',
    canResign: canResign(entry),
    rejection: rejection ? { reason: rejection.reason, message: rejection.message } : null,
    refused: entry.refused,
    error: entry.error,
  };
}
