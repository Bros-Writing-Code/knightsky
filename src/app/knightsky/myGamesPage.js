// @ts-check
// One account connection serves both the game cards and the challenge modal.
import { loadAvatar } from './avatar.js';
import { openChallengeModal } from './challengeModal.js';
import { connectChallenges } from './challengeServices.js';
import { mountMyGames } from './myGames.js';
import { gameCards } from './myGamesData.js';

const root = /** @type {HTMLElement} */ (document.getElementById('my-games'));
const note = /** @type {HTMLElement} */ (document.getElementById('games-status'));
/** @type {Map<string, import('./myGamesModel.js').Opponent>} */
const opponents = new Map();
const requested = new Set();
/** @type {Awaited<ReturnType<typeof connectChallenges>> | undefined} */
let services;
/** @type {ReturnType<typeof mountMyGames> | undefined} */
let view;
let stopped = false;
let previous = '';
// The store has no initial-listing completion signal. Give empty results a short grace period.
const INITIAL_LOADING_MS = 3000;
let loading = true;
let loadingTimer = 0;
let connectionError = false;

/** Ends the initial loading state without disturbing an existing game view. */
function finishLoading() {
  loading = false;
  window.clearTimeout(loadingTimer);
  note.classList.remove('is-loading');
  if (!connectionError && services) {
    note.textContent = services.signedIn
      ? 'Games appear here as they are found.'
      : 'Sign in to see your online games.';
  }
}

/** Refreshes only when the card data changes; the mounted view retains its selection. */
function refresh() {
  if (!services || stopped) {
    return;
  }
  const account = services;
  const games = account.listGames();
  const cards = gameCards(games, opponents);
  if (loading && (cards.live.length || cards.correspondence.length)) {
    finishLoading();
  }
  const key = JSON.stringify({ ...cards, loading });
  if (key !== previous) {
    previous = key;
    if (view) {
      view.update({ ...cards, loading });
    } else {
      view = mountMyGames(root, {
        ...cards,
        loading,
        clock: account.clock,
        maxCorrespondencePages: Infinity,
        onChallenge: () => openChallengeModal(account),
      });
    }
  }
  for (const game of games) {
    const did = game.opponentDid;
    if (game.phase === 'ended' || requested.has(did)) {
      continue;
    }
    requested.add(did);
    // Lookups never block the board; a failed lookup leaves the DID as a fallback.
    account.findPlayer(did).then((player) => {
      if (player && !stopped) {
        opponents.set(did, { name: player.name, handle: player.handle });
        refresh();
      }
    });
  }
}

/** Stops the watcher and view when leaving the page or losing the session. */
function stop() {
  stopped = true;
  window.clearTimeout(loadingTimer);
  services?.stop();
  view?.stop();
}

/** Only a successful store update or reconnect clears a connection error. */
function recover() {
  if (stopped) {
    return;
  }
  if (connectionError) {
    connectionError = false;
    note.textContent = loading ? 'Loading your games…' : 'Games appear here as they are found.';
  }
  refresh();
}

view = mountMyGames(root, {
  live: [],
  correspondence: [],
  loading: true,
  maxCorrespondencePages: Infinity,
  clock: (id) => services?.clock(id) ?? null,
  onChallenge: () => {
    if (services) {
      openChallengeModal(services);
    }
  },
});
window.addEventListener('pagehide', stop);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    window.location.reload();
  }
});
connectChallenges('../', {
  onSignedIn: (did) => {
    const avatar = document.getElementById('nav-avatar');
    if (avatar && !stopped) {
      void loadAvatar(avatar, did);
    }
  },
  onSignedOut: () => {
    stop();
    root.replaceChildren();
    window.location.replace(import.meta.env.BASE_URL);
  },
  onChange: recover,
  onReconnect: recover,
  onError: (message) => {
    if (!stopped) {
      connectionError = true;
      note.classList.remove('is-loading');
      note.textContent = `Could not update games: ${message}`;
    }
  },
})
  .then((account) => {
    if (stopped) {
      account.stop();
      return;
    }
    services = account;

    if (!account.signedIn) {
      finishLoading();
    } else {
      loadingTimer = window.setTimeout(() => {
        if (!stopped) {
          finishLoading();
          refresh();
        }
      }, INITIAL_LOADING_MS);
    }
    refresh();
  })
  .catch(() => {
    if (!stopped) {
      connectionError = true;
      finishLoading();
      view?.update({ live: [], correspondence: [], loading: false });
      note.textContent = 'Could not connect to your games. Reload to try again.';
    }
  });
