// @ts-check
/// <reference types="vite/client" />
import './login.css';
import { getProfile, initAuth, onSessionDeleted, signOut } from '../../atproto/auth.js';
import { mountLeaderboard } from './leaderboard.js';

/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** Initializes the temporary home view, restores the signed-in session and loads the friend leaderboard. */
export async function mountHome() {
  /** @type {Awaited<ReturnType<typeof initAuth>>} */
  let session;
  let signingOut = false;
  const returnToLogin = () => window.location.replace(import.meta.env.BASE_URL);
  const logout = /** @type {HTMLButtonElement} */ (element('logout'));
  onSessionDeleted((sub) => {
    if (!signingOut && session?.sub === sub) {
      session = undefined;
      returnToLogin();
    }
  });
  logout.addEventListener('click', async () => {
    signingOut = true;
    logout.disabled = true;
    element('signout-error').textContent = '';
    try {
      if (session) {
        await signOut(session);
      }
      returnToLogin();
    } catch {
      element('signout-error').textContent =
        'Sign out could not be fully confirmed. Return to sign in and try again.';
      logout.disabled = false;
      element('home-error').hidden = false;
    } finally {
      signingOut = false;
    }
  });
  try {
    session = await initAuth();
  } catch {
    element('checking').hidden = true;
    element('home-error').hidden = false;
    return;
  }
  if (!session) {
    returnToLogin();
    return;
  }
  const did = session.sub;
  element('checking').hidden = true;
  element('signed-in').hidden = false;
  element('account').textContent = did;
  element('leaderboard').hidden = false;
  void mountLeaderboard(did);
  try {
    const { displayName, handle } = await getProfile(did);
    if (session?.sub === did) {
      element('account').textContent = displayName ? `${displayName} (@${handle})` : `@${handle}`;
    }
  } catch {
    // The DID remains visible if the public profile is unavailable.
  }
}
