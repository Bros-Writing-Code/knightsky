// Pure logic for the Profile screen: record filtering, statistics, timestamps and PGN.
// No DOM or network access, so these helpers run under plain Vitest.

import { GameStatetoFEN, replayPGN } from '../../engine/index.js';

/**
 * A game record as read from a PDS. The value is untrusted until its fields are checked.
 * @typedef {object} GameRecord
 * @property {string} uri AT URI containing the record key.
 * @property {string} [cid] Content identifier returned by the PDS.
 * @property {any} value Raw record payload.
 */

/**
 * A completed game's fields used by the profile.
 * @typedef {object} FinishedGameValue
 * @property {'ended'} status
 * @property {'win' | 'draw' | 'loss'} result From the record owner's perspective.
 * @property {'white' | 'black'} color The record owner's side.
 * @property {string} opponent Opponent's DID.
 * @property {string} pgn Mainline move text.
 * @property {string} termination How the game ended.
 * @property {string} [fen] Stored final position, checked separately before export.
 */

/** @typedef {GameRecord & {value: FinishedGameValue}} FinishedGame */

// AT Protocol TIDs use a sortable base-32 alphabet, not standard RFC 4648 base32.
const ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/**
 * Reads the creation time from a record's TID, not the time the game ended.
 * @param {string} uri AT URI of the game record.
 * @returns {Date | null} Creation date, or null for an invalid TID or date.
 */
export function startedAt(uri) {
  const key = uri.split('/').pop();
  if (!/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(key)) {
    return null;
  }
  // Keep the full TID in a BigInt to avoid losing precision during decoding.
  let value = 0n;
  for (const char of key) {
    value = value * 32n + BigInt(ALPHABET.indexOf(char));
  }
  // The low 10 bits are the clock identifier; the remaining bits count microseconds.
  const date = new Date(Number((value >> 10n) / 1000n));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Keeps ended games with the fields needed for the profile; PGN/FEN consistency is checked later.
 * @param {Array<{value?: any}>} records Raw records, which may lack a payload.
 * @returns {FinishedGame[]} Completed records in their original order.
 */
export function finishedGames(records) {
  return records.filter(
    ({ value }) =>
      value?.status === 'ended' &&
      ['win', 'draw', 'loss'].includes(value.result) &&
      ['white', 'black'].includes(value.color) &&
      typeof value.opponent === 'string' &&
      typeof value.pgn === 'string' &&
      typeof value.termination === 'string',
  );
}

/**
 * Counts completed games by result, from the signed-in player's perspective.
 * @param {FinishedGame[]} games
 * @returns {{total: number, wins: number, draws: number, losses: number}}
 */
export function gameStats(games) {
  return {
    total: games.length,
    wins: games.filter((g) => g.value.result === 'win').length,
    draws: games.filter((g) => g.value.result === 'draw').length,
    losses: games.filter((g) => g.value.result === 'loss').length,
  };
}

/**
 * Replays the stored PGN and compares the resulting position with the stored FEN.
 * @param {FinishedGame} record
 * @returns {number | null} Half-move count, or null if replay or position validation fails.
 */
export function inspectGame(record) {
  const { pgn, fen } = record.value;
  const replay = replayPGN(pgn);
  if (!replay.ok || GameStatetoFEN(replay.value) !== fen) {
    return null;
  }
  return replay.value.moveHistory.length;
}

/**
 * Builds a standalone PGN with the seven standard tags and a final result token.
 * Call inspectGame first when exporting records from a PDS.
 * @param {FinishedGame} record
 * @param {string} player Record owner's display name or fallback DID.
 * @param {string} opponent Opponent's display name or fallback DID.
 * @returns {string} PGN file contents.
 */
export function exportPGN(record, player, opponent) {
  const { color, result, pgn } = record.value;
  const token =
    // Record results are relative to the owner; PGN results are relative to White.
    result === 'draw' ? '1/2-1/2' : (result === 'win') === (color === 'white') ? '1-0' : '0-1';
  const escape = (value) =>
    String(value)
      // Keep tag values on one line and escape PGN string delimiters.
      .replace(/[\r\n]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"');
  const tags = {
    // The record does not provide the PGN event date or round.
    Event: 'Knightsky',
    Site: 'Knightsky',
    Date: '????.??.??',
    Round: '?',
    White: color === 'white' ? player : opponent,
    Black: color === 'black' ? player : opponent,
    Result: token,
  };
  // Stored PGN is canonical mainline move text, without tags or result.
  return (
    Object.entries(tags)
      .map(([k, v]) => `[${k} "${escape(v)}"]`)
      .join('\n') +
    '\n\n' +
    pgn
      .trim()
      .replace(/(?:1-0|0-1|1\/2-1\/2|\*)$/, '')
      .trim() +
    ' ' +
    token +
    '\n'
  );
}
