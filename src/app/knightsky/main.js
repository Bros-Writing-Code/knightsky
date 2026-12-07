// @ts-check
import './login.css';
import { clearPendingInvite, isOAuthCallback, readPendingInvite } from './invite-state.js';
import { mountLogin } from './login.js';

const hasExplicitInvite = new URLSearchParams(window.location.search).has('game');
/** @type {string | null} */
let pendingUri = null;
if (hasExplicitInvite) {
  clearPendingInvite();
} else if (isOAuthCallback()) {
  pendingUri = readPendingInvite();
} else {
  clearPendingInvite();
}

if (hasExplicitInvite || pendingUri) {
  const loginView = /** @type {HTMLElement} */ (document.getElementById('login-view'));
  const inviteView = /** @type {HTMLElement} */ (document.getElementById('invite-view'));
  loginView.hidden = true;
  inviteView.hidden = false;
  import('./invite.js')
    .then(({ mountInvite }) => mountInvite(pendingUri))
    .catch(() => {
      const loading = /** @type {HTMLElement} */ (document.getElementById('invite-loading'));
      const content = /** @type {HTMLElement} */ (document.getElementById('invite-content'));
      const errorPanel = /** @type {HTMLElement} */ (document.getElementById('invite-error-panel'));
      const error = /** @type {HTMLElement} */ (document.getElementById('invite-error'));

      inviteView.hidden = false;
      inviteView.setAttribute('aria-busy', 'false');
      loading.hidden = true;
      content.hidden = true;
      errorPanel.hidden = false;
      error.textContent = 'The invitation view could not load. Reload this page to try again.';
      document.title = 'Knightsky — Game invitation';
    });
} else {
  mountLogin();
}
