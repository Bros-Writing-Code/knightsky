// @ts-check
/**
 * leaderboard.js — the friend leaderboard (#70): reads the finished games of a player and their
 * Bluesky mutuals from their own repos. Records are untrusted, so malformed ones are skipped and
 * reads are capped.
 */
import { DID, GAME } from './pds.js';

/**
 * @typedef {import('./pds.js').FetchedRecord} FetchedRecord
 * @typedef {import('./pds.js').PdsReader} PdsReader
 */

/** Results a finished game record may claim, from its owner's side. */
const RESULTS = new Set(['win', 'loss', 'draw']);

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
