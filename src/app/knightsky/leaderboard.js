// @ts-check
/**
 * leaderboard.js — the friend leaderboard on the Profile page (#74). It loads the ranking from
 * getFriendLeaderboard() (#70) and fills the table in profile.html. Ratings are friend Elo from
 * games confirmed by both players' records; see docs/adr/0015-friend-leaderboard.md.
 */
import './leaderboard.css';
import { getFriendLeaderboard } from '../../atproto/leaderboard.js';

/**
 * @typedef {import('../../atproto/leaderboard.js').LeaderboardRow} LeaderboardRow
 * @typedef {{ rank: number, name: string, rating: string, record: string, isMe: boolean }} LeaderboardLine
 *   `rating` ends in "?" while provisional; `record` is wins-losses-draws.
 */

/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Turns ranked leaderboard rows into the text shown in each table row.
 *
 * @param {LeaderboardRow[]} players ranked, from getFriendLeaderboard()
 * @param {string} [myName] what to show for my own row, which has no handle
 * @returns {LeaderboardLine[]}
 */
export function formatLeaderboard(players, myName = 'You') {
  return players.map((player, index) => ({
    rank: index + 1,
    name: player.isMe ? myName : playerName(player),
    rating: player.provisional ? `${player.rating}?` : String(player.rating),
    record: `${player.wins}-${player.losses}-${player.draws}`,
    isMe: player.isMe,
  }));
}

/** @param {LeaderboardRow} player */
function playerName({ displayName, handle, did }) {
  if (handle) {
    return displayName ? `${displayName} (@${handle})` : `@${handle}`;
  }
  return did;
}

/**
 * Loads the signed-in player's friend leaderboard and shows it on the Profile page. Never throws:
 * a failure is shown in the leaderboard's status line instead.
 *
 * @param {string} did the signed-in player
 * @param {{ load?: typeof getFriendLeaderboard }} [options] `load` is replaceable for tests
 * @returns {Promise<void>}
 */
export async function mountLeaderboard(did, { load = getFriendLeaderboard } = {}) {
  const status = element('leaderboard-status');
  const table = element('leaderboard-table');
  const note = element('leaderboard-note');
  const legend = element('leaderboard-legend');
  status.textContent = 'Loading your friends…';
  status.hidden = false;
  table.hidden = true;
  legend.hidden = true;
  note.hidden = true;
  let result;
  try {
    result = await load(did);
  } catch {
    status.textContent = 'Could not load the friend leaderboard. Try refreshing the page.';
    return;
  }
  const { players, unreachable } = result;
  // Only "no friends" when nobody was left unread: an unreadable friend still gets the note.
  if (players.length <= 1 && unreachable.length === 0) {
    status.textContent =
      'No friends on Knightsky yet. Your Bluesky mutuals show up here after their first game.';
    return;
  }
  element('leaderboard-rows').replaceChildren(...formatLeaderboard(players).map(tableRow));
  status.hidden = true;
  table.hidden = false;
  legend.hidden = false;
  const message = unreachableNote(unreachable, did);
  if (message) {
    note.textContent = message;
    note.hidden = false;
  }
}

/**
 * The note for repos that couldn't be read. Unreadable friends are left off the board, and if
 * my own repo can't be read, my rating is missing my games.
 *
 * @param {string[]} unreachable - DIDs whose repos couldn't be read
 * @param {string} myDid
 * @returns {string} The note, or '' when every repo was read.
 */
export function unreachableNote(unreachable, myDid) {
  const friends = unreachable.filter((did) => did !== myDid).length;
  const parts = [];
  if (unreachable.includes(myDid)) {
    parts.push('Could not read your own games, so your rating may be off.');
  }
  if (friends > 0) {
    const who = friends === 1 ? '1 friend' : `${friends} friends`;
    parts.push(`Could not read games from ${who}, so they are not listed. Try refreshing.`);
  }
  return parts.join(' ');
}

/** @param {LeaderboardLine} line */
function tableRow(line) {
  const row = document.createElement('tr');
  if (line.isMe) {
    row.className = 'me';
  }
  row.append(
    ...[String(line.rank), line.name, line.rating, line.record].map((text) => {
      const cell = document.createElement('td');
      cell.textContent = text;
      return cell;
    }),
  );
  return row;
}
