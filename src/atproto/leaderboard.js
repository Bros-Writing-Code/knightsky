// @ts-check
/**
 * leaderboard.js — the friend leaderboard (#70): reads the finished games of a player and their
 * Bluesky mutuals from their own repos, counts only games both players' records agree on, and
 * rates everyone with Elo. Runs entirely in the browser: no backend. Records are untrusted, so
 * malformed ones are skipped and reads are capped.
 */
import { findMutuals } from './mutuals.js';
import { DID, GAME, createPdsReader, parseAtUri } from './pds.js';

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
 * @typedef {{ did: string, handle?: string, displayName?: string, isMe: boolean }} Player
 * @typedef {Player & PlayerRating} LeaderboardRow
 * @typedef {{
 *   fetch?: typeof fetch,
 *   reader?: Pick<PdsReader, 'listRecords'>,
 *   limit?: number,
 *   maxGames?: number,
 * }} LeaderboardOptions
 * @typedef {{
 *   rating: number,
 *   wins: number,
 *   losses: number,
 *   draws: number,
 *   games: number,
 *   provisional: boolean,
 * }} PlayerRating
 *   `rating` is rounded to a whole number; `provisional` is true with fewer than PROVISIONAL_GAMES
 *   games, since a rating built on a few games mostly reflects the starting value.
 *
 *   `uri` and `startedAt` come from the challenger's record: its URI, and its record key (a
 *   TID, so sorting by it sorts games by when they were created). `winner` is null for a draw.
 */

/** Results a finished game record may claim, from its owner's side. */
const RESULTS = new Set(['win', 'loss', 'draw']);

/** Everyone's rating before their first counted game. */
export const START_RATING = 1200;
/** How far one game moves a rating (the K-factor). 32 is the usual value for new players. */
const K_FACTOR = 32;
/** Ratings from fewer games than this are marked provisional. */
export const PROVISIONAL_GAMES = 5;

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
export async function readFinishedGames(reader, did, options = {}) {
  return (await readGames(reader, did, options)).finished;
}

/**
 * Reads a player's game records once: their finished games, and whether they have any Knightsky
 * game at all (finished or not), so the leaderboard can leave out mutuals who never played.
 *
 * @param {Pick<PdsReader, 'listRecords'>} reader
 * @param {string} did
 * @param {{ maxGames?: number }} [options]
 * @returns {Promise<{ finished: FetchedRecord[], hasGames: boolean }>}
 */
async function readGames(reader, did, { maxGames = 200 } = {}) {
  /** @type {FetchedRecord[]} */
  const finished = [];
  let read = 0;
  for await (const record of reader.listRecords(did, GAME)) {
    read += 1;
    if (read > maxGames) {
      break;
    }
    if (isFinishedGame(record, did)) {
      finished.push(record);
    }
  }
  return { finished, hasGames: read > 0 };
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

/**
 * Elo ratings from confirmed games (#70), with each player's record. Everyone starts at
 * START_RATING and the games are replayed oldest first, so each result is weighed against the
 * ratings the two players had at the time: beating a stronger player gains more than beating a
 * weaker one. Only the given games count, so this is a "friend Elo" for the games a client can
 * read, not a global rating.
 *
 * @param {ConfirmedGame[]} games from confirmGames(), oldest first
 * @returns {Map<string, PlayerRating>} keyed by DID, for every player in `games`
 */
export function rateGames(games) {
  /** @type {Map<string, { rating: number, wins: number, losses: number, draws: number }>} */
  const players = new Map();
  const player = (/** @type {string} */ did) => {
    let entry = players.get(did);
    if (!entry) {
      entry = { rating: START_RATING, wins: 0, losses: 0, draws: 0 };
      players.set(did, entry);
    }
    return entry;
  };
  for (const { white, black, winner } of games) {
    const [w, b] = [player(white), player(black)];
    const expectedWhite = 1 / (1 + 10 ** ((b.rating - w.rating) / 400));
    const scoreWhite = winner === 'white' ? 1 : winner === 'black' ? 0 : 0.5;
    const change = K_FACTOR * (scoreWhite - expectedWhite);
    w.rating += change;
    b.rating -= change;
    if (winner === null) {
      w.draws += 1;
      b.draws += 1;
    } else {
      const [won, lost] = winner === 'white' ? [w, b] : [b, w];
      won.wins += 1;
      lost.losses += 1;
    }
  }
  /** @type {Map<string, PlayerRating>} */
  const ratings = new Map();
  for (const [did, { rating, wins, losses, draws }] of players) {
    const played = wins + losses + draws;
    ratings.set(did, {
      rating: Math.round(rating),
      wins,
      losses,
      draws,
      games: played,
      provisional: played < PROVISIONAL_GAMES,
    });
  }
  return ratings;
}

/**
 * The friend leaderboard for `myDid` (#70, for the #74 view): me and my Bluesky mutuals, ranked
 * by Elo from the games both players' records agree on. Only games between two players on the list
 * count, so a friend can't raise their rating by playing a second account I don't follow.
 *
 * Only mutuals with at least one Knightsky game record (finished or not) are listed, so the
 * board isn't filled with every Bluesky mutual; I'm always listed. A repo that can't be read
 * doesn't fail the whole leaderboard: its player is left out and listed in `unreachable`, so the
 * UI can say some results are missing.
 *
 * Ranked by rating, then games played, then DID, so ties always come out in the same order. My
 * own entry has no handle (the Bluesky lists don't include me); use getProfile() to show it.
 *
 * @param {string} myDid
 * @param {LeaderboardOptions} [options] `limit` mutuals (default 50), `maxGames` per repo
 *   (default 200)
 * @returns {Promise<{ players: LeaderboardRow[], unreachable: string[] }>}
 */
export async function getFriendLeaderboard(myDid, options = {}) {
  const { fetch, limit = 50, maxGames = 200 } = options;
  const reader = options.reader ?? createPdsReader({ fetch });
  const mutuals = await findMutuals(myDid, { fetch, limit });
  /** @type {Player[]} */
  const players = [{ did: myDid, isMe: true }, ...mutuals.map((m) => ({ ...m, isMe: false }))];
  /** @type {string[]} */
  const unreachable = [];
  const listed = new Set(players.map((player) => player.did));
  const reads = await Promise.all(
    players.map(({ did }) =>
      readGames(reader, did, { maxGames }).catch(() => {
        unreachable.push(did);
        return { finished: [], hasGames: false };
      }),
    ),
  );
  const friendGames = confirmGames(reads.flatMap((read) => read.finished)).filter(
    (game) => listed.has(game.white) && listed.has(game.black),
  );
  const ratings = rateGames(friendGames);
  // Me always; mutuals only once they have a Knightsky game (#144 review).
  const playing = players.filter((player, i) => player.isMe || reads[i].hasGames);
  const rows = playing.map((player) => ({ ...player, ...(ratings.get(player.did) ?? unrated()) }));
  rows.sort(
    (a, b) =>
      b.rating - a.rating || b.games - a.games || (a.did < b.did ? -1 : a.did > b.did ? 1 : 0),
  );
  return { players: rows, unreachable };
}

/** @returns {PlayerRating} the entry for a player with no confirmed games */
function unrated() {
  return { rating: START_RATING, wins: 0, losses: 0, draws: 0, games: 0, provisional: true };
}
