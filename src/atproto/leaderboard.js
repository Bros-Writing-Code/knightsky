// @ts-check
/**
 * leaderboard.js — the friend leaderboard (#70): reads the finished games of a player and their
 * Bluesky mutuals from their own repos. Records are untrusted, so malformed ones are skipped and
 * reads are capped.
 */
import { DID, GAME, parseAtUri } from './pds.js';

/**
 * @typedef {import('./pds.js').FetchedRecord} FetchedRecord
 * @typedef {import('./pds.js').PdsReader} PdsReader
 * @typedef {{
 *   uri: string,
 *   startedAt: string,
 *   white: string,
 *   black: string,
 *   winner: 'white' | 'black' | null,
 *   termination: string,
 * }} ConfirmedGame
 *   `uri` and `startedAt` come from the challenger's record: its URI, and its record key (a
 *   TID, so sorting by it sorts games by when they were created). `winner` is null for a draw.
 */

/** Results a finished game record may claim, from its owner's side. */
const RESULTS = new Set(['win', 'loss', 'draw']);

/** The result the other player's record must claim. */
const OPPOSITE = { win: 'loss', loss: 'win', draw: 'draw' };

/**
 * A player's finished games: their game records that say the game ended, newest first. Reads at
 * most `maxGames` records, because every mutual's repo is read. The results are still only the
 * owner's claims; they are checked against the opponents' records before they count.
 *
 * @param {Pick<PdsReader, 'listRecords'>} reader from createPdsReader()
 * @param {string} did the player whose repo to read
 * @param {{ maxGames?: number }} [options] `maxGames` defaults to 200
 * @returns {Promise<FetchedRecord[]>}
 */
export async function readFinishedGames(reader, did, { maxGames = 200 } = {}) {
  /** @type {FetchedRecord[]} */
  const games = [];
  let read = 0;
  for await (const record of reader.listRecords(did, GAME)) {
    read += 1;
    if (read > maxGames) {
      break;
    }
    if (isFinishedGame(record, did)) {
      games.push(record);
    }
  }
  return games;
}

/**
 * Whether `record` claims a finished game against someone else, with a termination and a result.
 *
 * @param {any} record
 * @param {string} owner the DID of the repo the record came from
 */
function isFinishedGame(record, owner) {
  const value = record?.value;
  return (
    value?.status === 'ended' &&
    typeof value.opponent === 'string' &&
    DID.test(value.opponent) &&
    value.opponent !== owner &&
    RESULTS.has(value.result) &&
    typeof value.termination === 'string' &&
    value.termination !== ''
  );
}

/**
 * The games both players' records agree on (#70). Each game has two records: the challenger's,
 * and the accepting player's, whose `challenge` points at the challenger's. A game counts only if
 * both records are among `records` and agree: each names the other's owner as the opponent, the
 * colors differ, the termination is the same and the results are opposite. So no one can add a
 * win by writing to their own repo. Each game is returned once, oldest first.
 *
 * @param {FetchedRecord[]} records finished games from readFinishedGames(), from every repo read
 * @returns {ConfirmedGame[]}
 */
export function confirmGames(records) {
  /** @type {Map<string, FetchedRecord>} */
  const byUri = new Map(records.map((record) => [record.uri, record]));
  /** @type {Map<string, ConfirmedGame>} */
  const games = new Map();
  for (const accepted of records) {
    const challenger = byUri.get(accepted.value?.challenge?.uri);
    const game = challenger && pairGame(challenger, accepted);
    if (game && !games.has(game.uri)) {
      games.set(game.uri, game);
    }
  }
  return [...games.values()].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
}

/**
 * The confirmed game behind a challenger's record and the record that accepted it, or null if
 * the two records don't agree.
 *
 * @param {FetchedRecord} challenger
 * @param {FetchedRecord} accepted
 * @returns {ConfirmedGame | null}
 */
function pairGame(challenger, accepted) {
  const [mine, theirs] = [parseAtUri(challenger.uri), parseAtUri(accepted.uri)];
  const [a, b] = [challenger.value, accepted.value];
  const agree =
    mine?.collection === GAME &&
    theirs?.collection === GAME &&
    mine.did !== theirs.did &&
    a.opponent === theirs.did &&
    b.opponent === mine.did &&
    a.challenge === undefined &&
    a.color !== b.color &&
    a.termination === b.termination &&
    OPPOSITE[/** @type {'win' | 'loss' | 'draw'} */ (a.result)] === b.result;
  if (!agree) {
    return null;
  }
  const [white, black] = a.color === 'white' ? [mine.did, theirs.did] : [theirs.did, mine.did];
  const challengerWon = a.result === 'win' ? a.color : b.color;
  return {
    uri: challenger.uri,
    startedAt: mine.rkey,
    white,
    black,
    winner: a.result === 'draw' ? null : /** @type {'white' | 'black'} */ (challengerWon),
    termination: a.termination,
  };
}
