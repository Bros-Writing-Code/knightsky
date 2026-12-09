// @ts-check
// Game records for the browser tests, and an opponent who plays through the fake server
// (fakeServer.js). The opponent writes only their own repo and works out positions with our own
// engine, as their copy of the app would; the page under test still checks every record itself.

import { GameStatetoFEN, START_FEN, appendMove, replayPGN } from '../src/engine/index.js';
import { nextTid, stored } from './fakeServer.js';
import { PLAYER } from './signedIn.js';

/** @typedef {import('./fakeServer.js').FakeServer} FakeServer */
/** @typedef {import('./fakeServer.js').StoredRecord} StoredRecord */
/** @typedef {{ initialMs: number, incrementMs: number, remainingMs?: number, movedAt?: string }} Clock */

export const GAME = 'app.knightsky.game';
export const REJECT = 'app.knightsky.reject';
/** The opponent in every test. A did:plc is "did:plc:" and 24 base32 characters. */
export const BOB = 'did:plc:dddddddddddddddddddddddd';
export const BOB_PROFILE = { handle: 'bob.bsky.social', displayName: 'Bob Example' };
export { START_FEN };

const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/**
 * The record key of an acceptance of the invitation at `inviteKey` from `challenger`, as every
 * client works it out (acceptanceKey in src/atproto/records.js): one microsecond after the
 * invitation, with a clock ID from the 32-bit FNV-1a hash of the challenger's DID.
 *
 * @param {string} inviteKey
 * @param {string} challenger
 */
export function acceptanceKey(inviteKey, challenger) {
  let value = 0n;
  for (const char of inviteKey) {
    value = value * 32n + BigInt(TID_ALPHABET.indexOf(char));
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < challenger.length; i += 1) {
    hash = Math.imul(hash ^ challenger.charCodeAt(i), 0x01000193) >>> 0;
  }
  let key = (((value >> 10n) + 1n) << 10n) | BigInt(hash & 1023);
  let tid = '';
  for (let i = 0; i < 13; i += 1) {
    tid = TID_ALPHABET[Number(key % 32n)] + tid;
    key /= 32n;
  }
  return tid;
}

/**
 * The URI of Bob's acceptance of the player's invitation at `inviteUri`.
 *
 * @param {string} inviteUri
 */
export function acceptanceUri(inviteUri) {
  return `at://${BOB}/${GAME}/${acceptanceKey(inviteUri.split('/').pop() ?? '', PLAYER)}`;
}

/**
 * A new game record's value: an invitation, or with `challenge` an acceptance.
 *
 * @param {{ opponent: string, color: 'white' | 'black', clock?: Clock, challenge?: { uri: string, cid: string } }} terms
 */
export function newGame({ opponent, color, clock, challenge }) {
  return {
    $type: GAME,
    opponent,
    color,
    ...(challenge ? { challenge } : {}),
    pgn: '',
    fen: START_FEN,
    status: 'active',
    ...(clock ? { clock: { remainingMs: clock.initialMs, ...clock } } : {}),
  };
}

/**
 * The record of `owner` at `pgn`, with its FEN worked out by the engine.
 *
 * @param {StoredRecord} record
 * @param {string} pgn
 * @param {Record<string, any>} [changes] more fields, such as `status` or `clock`
 */
export function atPgn(record, pgn, changes = {}) {
  const replay = replayPGN(pgn);
  if (!replay.ok) {
    throw new Error(`Bad PGN in a test: ${replay.error}`);
  }
  return {
    ...record,
    value: { ...record.value, pgn, fen: GameStatetoFEN(replay.value), ...changes },
  };
}

/**
 * The player's invitation to `opponent`, stored before the page opens, and the opponent's
 * acceptance of it.
 *
 * @param {{ color: 'white' | 'black', clock?: Clock }} terms the player's colour and the clock
 * @returns {{ invite: StoredRecord, acceptance: StoredRecord }}
 */
export function acceptedGame({ color, clock }) {
  const invite = stored(
    `at://${PLAYER}/${GAME}/${nextTid()}`,
    newGame({ opponent: BOB, color, clock }),
  );
  const value = newGame({
    opponent: PLAYER,
    color: color === 'white' ? 'black' : 'white',
    clock,
    challenge: { uri: invite.uri, cid: invite.cid },
  });
  return { invite, acceptance: stored(acceptanceUri(invite.uri), value) };
}

/**
 * Bob, the opponent: plays a game against the player by writing his own record on the fake
 * server, which tells the page through Jetstream.
 */
export class Opponent {
  /**
   * @param {FakeServer} server
   * @param {string} myUri the player's record in the game
   * @param {string} theirUri Bob's record in the game
   */
  constructor(server, myUri, theirUri) {
    this.server = server;
    this.myUri = myUri;
    this.theirUri = theirUri;
  }

  /** The player's latest record in this game. */
  get mine() {
    const record = this.server.get(this.myUri);
    if (!record) {
      throw new Error(`The server has no ${this.myUri}`);
    }
    return record;
  }

  /** Bob's latest record in this game. */
  get theirs() {
    const record = this.server.get(this.theirUri);
    if (!record) {
      throw new Error(`The server has no ${this.theirUri}`);
    }
    return record;
  }

  /**
   * Accepts the player's invitation, which the server already holds, as Bob's app would.
   *
   * @param {FakeServer} server
   * @param {string} inviteUri
   */
  static accept(server, inviteUri) {
    const invite = server.get(inviteUri);
    if (!invite) {
      throw new Error(`The server has no ${inviteUri}`);
    }
    const { color, clock } = invite.value;
    const value = newGame({
      opponent: PLAYER,
      color: color === 'white' ? 'black' : 'white',
      clock,
      challenge: { uri: invite.uri, cid: invite.cid },
    });
    const acceptance = server.write(acceptanceUri(inviteUri), value);
    return new Opponent(server, inviteUri, acceptance.uri);
  }

  /**
   * Plays one move after the player's latest one, e.g. "e7e5".
   *
   * @param {string} uci
   * @param {Record<string, any>} [changes] more fields, such as a `clock`
   */
  play(uci, changes = {}) {
    const next = appendMove(this.mine.value.pgn, uci);
    if (!next.ok) {
      throw new Error(`Bob can't play ${uci}: ${next.error}`);
    }
    const { pgn, state } = next.value;
    return this.update({ pgn, fen: GameStatetoFEN(state), status: 'active', ...changes });
  }

  /**
   * Changes Bob's record, keeping everything else.
   *
   * @param {Record<string, any>} changes
   */
  update(changes) {
    return this.server.write(this.theirUri, { ...this.theirs.value, ...changes });
  }

  /** The game so far: whichever of the two records has more moves. */
  latest() {
    const [mine, theirs] = [this.mine.value, this.theirs.value];
    const { pgn, fen } = mine.pgn.length > theirs.pgn.length ? mine : theirs;
    return { pgn, fen };
  }

  /** Offers a draw at the latest position, as Bob's app writes it. */
  offerDraw() {
    return this.update({ ...this.latest(), status: 'drawOffered' });
  }

  /** Accepts the player's draw offer. */
  acceptDraw() {
    return this.update({
      ...this.latest(),
      status: 'ended',
      termination: 'agreement',
      result: 'draw',
    });
  }

  /** Resigns at the latest position. */
  resign() {
    return this.update({
      ...this.latest(),
      status: 'ended',
      termination: 'resignation',
      result: 'loss',
    });
  }

  /** Bob's rejections of the player's records, newest first. */
  rejections() {
    return this.server.list(BOB, REJECT);
  }
}
