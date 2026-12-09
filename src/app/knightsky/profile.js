// Profile page controller: restores authentication, reads account and game data,
// and renders the dashboard. Record interpretation lives in profileModel.js.

import { createDidResolver, extractPdsUrl } from '@atproto-labs/did-resolver';
import { getProfile, initAuth, onSessionDeleted, signOut } from '../../atproto/auth.js';
import { createPdsReader, callXrpc, GAME } from '../../atproto/pds.js';
import { showAvatar } from './avatar.js';
import { mountLeaderboard } from './leaderboard.js';
import { finishedGames, gameStats, inspectGame, startedAt, exportPGN } from './profileModel.js';

/** @typedef {import('./profileModel.js').FinishedGame} FinishedGame */
/** @typedef {import('../../atproto/pds.js').FetchedRecord} FetchedRecord */

/** @param {string} id Element ID from profile.html. */
const el = (id) => document.getElementById(id);
const login = () => location.replace(import.meta.env.BASE_URL);
const reader = createPdsReader();
/** @type {Awaited<ReturnType<typeof initAuth>>} */
let session;
// Keep the raw records for the JSON download, not just the completed games shown below.
/** @type {FetchedRecord[]} */
let records = [];
let player = '';
let loading = false;
let signingOut = false;
// Cache promises so multiple rows for the same opponent share an in-flight lookup.
/** @type {Map<string, Promise<string>>} */
const names = new Map();

/**
 * Downloads locally generated content without sending it to a server.
 * @param {string} name Suggested filename.
 * @param {string} content File contents.
 * @param {string} type MIME type.
 */
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Give the browser time to start the download before releasing the blob URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The account's page on bsky.app, where its owner can edit the profile (#259). bsky.app takes a
 * handle or a plain DID; an encoded one (`did%3Aplc%3A…`) shows "profile not found".
 * @param {string} actor A handle or DID.
 */
export function blueskyProfileUrl(actor) {
  return `https://bsky.app/profile/${actor.replace(/[^A-Za-z0-9.:_-]/g, encodeURIComponent)}`;
}

/**
 * Loads public Bluesky identity details. The DID remains usable if the lookup fails.
 * @param {string} did Signed-in account DID.
 */
async function loadIdentity(did) {
  // Populate the stable account identifier before making the optional profile request.
  player = did;
  el('did').textContent = did;
  el('name').textContent = did;
  el('edit-profile').href = blueskyProfileUrl(did);
  try {
    const profile = await getProfile(did);
    player = profile.displayName || profile.handle;
    el('name').textContent = player;
    el('handle').textContent = `@${profile.handle}`;
    el('edit-profile').href = blueskyProfileUrl(profile.handle);
    el('bio').textContent = profile.description || 'No bio yet.';
    showAvatar(el('avatar'), player, profile.avatar);
    // The top-right logo uses the handle, as on My games.
    showAvatar(el('nav-avatar'), profile.handle, profile.avatar);
    if (profile.banner && /^https:\/\//i.test(profile.banner)) {
      el('banner').style.backgroundImage = `url(${JSON.stringify(profile.banner)})`;
      el('banner').classList.add('has-image');
    }
  } catch {
    el('bio').textContent = 'Bluesky profile unavailable.';
  }
}

/**
 * Resolves the account's PDS and lists its Knightsky record collections.
 * @param {string} did Signed-in account DID.
 */
async function loadRepo(did) {
  try {
    el('pds').textContent = extractPdsUrl(await createDidResolver({}).resolve(did)).host;
    const repo = await callXrpc(
      session.fetchHandler.bind(session),
      'com.atproto.repo.describeRepo',
      { params: { repo: did } },
    );
    el('collections').textContent =
      (repo.collections || []).filter((c) => c.startsWith('app.knightsky.')).join('\n') ||
      'No Knightsky collections yet.';
  } catch {
    el('collections').textContent = 'Could not load repository details.';
    if (el('pds').textContent === 'Loading…') {
      el('pds').textContent = 'Unavailable';
    }
  }
}

/**
 * Looks up an opponent's public name, sharing requests across rows.
 * Failed lookups fall back to the DID and are evicted so a later refresh can retry.
 * @param {string} did
 * @returns {Promise<string>}
 */
function opponentName(did) {
  if (!names.has(did)) {
    names.set(
      did,
      getProfile(did)
        .then((p) => p.displayName || p.handle)
        .catch(() => {
          names.delete(did);
          return did;
        }),
    );
  }
  return names.get(did);
}

/**
 * Builds one recent-game row, with PGN export enabled only after replay validation.
 * @param {FinishedGame} record
 * @returns {HTMLTableRowElement}
 */
function renderRow(record) {
  const row = document.createElement('tr');
  const { value } = record;
  const opponent = document.createElement('th');
  opponent.scope = 'row';
  opponent.textContent = value.opponent;
  row.append(opponent);
  // Render immediately using the DID; update the label and export name when lookup finishes.
  let name = value.opponent;
  void opponentName(value.opponent).then((n) => {
    name = n;
    opponent.textContent = n;
  });
  const moves = inspectGame(record);
  const date = startedAt(record.uri);
  // Opening names are not stored; convert the replay half-move count to full-move numbers.
  for (const text of [
    '—',
    moves === null ? 'Invalid' : String(Math.ceil(moves / 2)),
    value.result === 'win' ? 'Won' : value.result === 'loss' ? 'Lost' : 'Drawn',
    date?.toLocaleDateString() || '—',
  ]) {
    const cell = row.insertCell();
    cell.textContent = text;
  }
  row.cells[3].className =
    value.result === 'win' ? 'won' : value.result === 'loss' ? 'lost' : 'drawn';
  const button = document.createElement('button');
  button.className = 'export';
  button.textContent = 'PGN';
  button.disabled = moves === null;
  button.setAttribute('aria-label', 'Export game as PGN');
  button.onclick = () =>
    download(
      `knightsky-${record.uri.split('/').pop()}.pgn`,
      exportPGN(record, player, name),
      'application/x-chess-pgn',
    );
  row.insertCell().append(button);
  return row;
}

/**
 * Reads all game records and updates the totals and recent-game table.
 * Skips overlapping refreshes and refreshes during sign-out.
 */
async function refresh() {
  if (!session || loading || signingOut) {
    return;
  }
  loading = true;
  el('refresh').disabled = true;
  el('notice').textContent = 'Loading games…';
  try {
    // Collect every page for accurate totals and the raw-data export.
    const next = [];
    for await (const record of reader.listRecords(session.sub, GAME)) {
      next.push(record);
    }
    // Authentication may have changed while the records were being fetched.
    if (!session || signingOut) {
      return;
    }
    records = next;
    const games = finishedGames(records);
    for (const [key, count] of Object.entries(gameStats(games))) {
      el(key).textContent = String(count);
    }
    // The PDS reader yields newest-created records first; limit only the displayed rows.
    el('games').replaceChildren(...games.slice(0, 20).map(renderRow));
    el('download').disabled = false;
    el('notice').textContent = games.length
      ? `Showing ${Math.min(20, games.length)} of ${games.length} completed games, newest created first. Results are from your own records. Opening names and end dates are not stored.`
      : 'No completed online games yet.';
  } catch {
    el('notice').textContent = 'Could not refresh games. Try Refresh again.';
  } finally {
    loading = false;
    el('refresh').disabled = false;
  }
}

/** Restores authentication, wires page events and loads the dashboard. */
async function mountProfile() {
  // Handle revoked sessions and sign-out in another tab without a second local sign-out.
  onSessionDeleted((sub) => {
    if (session?.sub === sub && !signingOut) {
      session = undefined;
      login();
    }
  });
  try {
    session = await initAuth();
  } catch {
    el('status').textContent = 'Could not restore session. ';
    const a = document.createElement('a');
    a.href = import.meta.env.BASE_URL;
    a.textContent = 'Return to sign in';
    el('status').append(a);
    return;
  }
  if (!session) {
    login();
    return;
  }
  // Do not reveal account controls until a session has been restored.
  el('status').hidden = true;
  el('profile-body').hidden = false;
  el('logout').onclick = async () => {
    signingOut = true;
    el('logout').disabled = true;
    try {
      await signOut(session);
      session = undefined;
      login();
    } catch {
      el('notice').textContent = 'Sign out could not be confirmed. Please try again.';
      el('logout').disabled = false;
    } finally {
      signingOut = false;
    }
  };
  el('refresh').onclick = refresh;
  el('download').onclick = () =>
    download('knightsky-games.json', JSON.stringify(records, null, 2), 'application/json');
  // Refresh on return to the page and periodically while visible, without background polling.
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void refresh();
    }
  });
  setInterval(() => {
    if (!document.hidden) {
      void refresh();
    }
  }, 60000);
  // Loaded once, not on every refresh: it reads the games of every mutual.
  void mountLeaderboard(session.sub);
  // Identity, repository metadata and games are independent requests.
  await Promise.all([loadIdentity(session.sub), loadRepo(session.sub), refresh()]);
}

void mountProfile();
