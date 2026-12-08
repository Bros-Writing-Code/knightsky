// @ts-check
// One account connection serves both the game cards and the challenge modal.
import { openChallengeModal } from './challengeModal.js';
import { connectChallenges } from './challengeServices.js';
import { mountMyGames } from './myGames.js';
import { gameCards } from './myGamesData.js';
import { loadProfileAvatar } from './profileAvatar.js';

const root = /** @type {HTMLElement} */ (document.getElementById('my-games'));
const note = /** @type {HTMLElement} */ (document.getElementById('games-status'));
/** @type {Map<string, import('./myGamesModel.js').Opponent>} */
const opponents = new Map();
const requested = new Set();
/** @type {Awaited<ReturnType<typeof connectChallenges>> | undefined} */
let services;
let stopView = () => {};
let stopped = false;
let previous = '';

/** Refreshes only when the card data changes; old timers and resize observers are removed. */
function refresh() {
  if (!services || stopped) {
    return;
  }
  const account = services;
  const games = account.listGames();
  const cards = gameCards(games, opponents);
  const key = JSON.stringify(cards);
  if (key !== previous) {
    previous = key;
    stopView();
    stopView = mountMyGames(root, {
      ...cards,
      clock: account.clock,
      maxCorrespondencePages: Infinity,
      onChallenge: () => openChallengeModal(account),
    });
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
  services?.stop();
  stopView();
}

window.addEventListener('pagehide', stop);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    window.location.reload();
  }
});
connectChallenges('../', {
  onSignedOut: () => {
    stop();
    root.replaceChildren();
    window.location.replace(import.meta.env.BASE_URL);
  },
  onChange: refresh,
  onError: (message) => {
    if (!stopped) {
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

    if (account.signedIn) {
      void loadProfileAvatar();
    }
    note.textContent = account.signedIn
      ? 'Games appear here as they are found.'
      : 'Sign in to see your online games.';
    refresh();
  })
  .catch(() => {
    if (!stopped) {
      note.textContent = 'Could not connect to your games. Reload to try again.';
    }
  });
