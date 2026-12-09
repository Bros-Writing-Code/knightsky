// @ts-check
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { getProfile, initAuth, onSessionDeleted, signIn, signOut } from '../../atproto/auth.js';
import { lexicons } from '../../atproto/lexicons.js';
import { GAME, asCodedError, codedError, createPdsReader, parseAtUri } from '../../atproto/pds.js';
import { createRecordWriter, parseInviteLink } from '../../atproto/records.js';
import { clearPendingInvite, isOAuthCallback, savePendingInvite } from './invite-state.js';
import './invite.css';

/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Record<string, string>} */
const LOAD_ERRORS = {
  InvalidRecord: 'This link does not contain a usable invitation.',
  RecordNotFound: 'This invitation no longer exists.',
  NetworkError:
    'Could not reach the inviting player’s server. Check your connection and try again.',
  PdsResolutionFailed: 'Could not find the inviting player’s server. Please try again.',
  RateLimited: 'The player’s server is limiting requests. Wait a moment, then try again.',
};

/** @type {Record<string, string>} */
const ACCEPT_ERRORS = {
  NetworkError: 'Could not confirm acceptance. Check your connection and try again.',
  RateLimited: 'Your account’s server is limiting requests. Wait a moment, then try again.',
  InvalidRecord:
    'This invitation could not be accepted. It may no longer be available to this account.',
};

/**
 * @typedef {{
 *   uri: string | null, reader: ReturnType<typeof createPdsReader> | null,
 *   invitation: import('../../atproto/pds.js').FetchedRecord | null,
 *   acceptance: import('../../atproto/records.js').WrittenRecord | null,
 *   session: Awaited<ReturnType<typeof initAuth>>, account: string, checking: boolean,
 *   action: 'idle' | 'signin' | 'switch' | 'accept', error: string, left: boolean, loading: boolean,
 *   restoreUrl: boolean, board: ReturnType<typeof Chessground> | null
 * }} InviteContext
 */

/**
 * Loads invitation details and restores authentication while keeping acceptance explicit.
 * @param {string | null} [pendingUri] URI captured before OAuth consumes its callback URL
 */
export async function mountInvite(pendingUri = null) {
  element('login-view').hidden = true;
  element('invite-view').hidden = false;
  document.title = 'Knightsky — Game invitation';
  const url = new URL(window.location.href);
  const restoreUrl = !url.searchParams.has('game') && pendingUri !== null;
  if (restoreUrl) {
    url.searchParams.set('game', pendingUri);
  }
  const uri = parseInviteLink(url.href);
  /** @type {InviteContext} */
  const context = {
    uri,
    reader: uri ? createPdsReader() : null,
    invitation: null,
    acceptance: null,
    session: undefined,
    account: '',
    checking: true,
    action: 'idle',
    error: '',
    left: false,
    loading: false,
    restoreUrl,
    board: null,
  };
  element('invite-retry').addEventListener('click', () => loadInvitation(context));
  element('invite-signin-form').addEventListener('submit', (event) => startSignIn(context, event));
  element('invite-switch-account').addEventListener('click', () => switchAccount(context));
  element('invite-accept').addEventListener('click', () => acceptInvitation(context));
  for (const id of ['invite-back', 'invite-decline']) {
    element(id).addEventListener('click', (event) => leaveInvitation(context, id, event));
  }
  onSessionDeleted((sub) => {
    if (context.session?.sub === sub) {
      context.session = undefined;
      context.account = '';
      context.acceptance = null;
      context.error =
        context.action === 'switch' ? '' : 'Your session ended. Sign in again to continue.';
      renderAuth(context);
    }
  });
  // Finish OAuth independently of record reads, including when the invitation server is down.
  const auth = uri || isOAuthCallback() ? restoreSession(context) : Promise.resolve();
  await Promise.all([auth, loadInvitation(context)]);
}

/** @param {InviteContext} context @param {string} id @param {MouseEvent} event */
function leaveInvitation(context, id, event) {
  if (id === 'invite-decline' && (context.action === 'accept' || context.acceptance)) {
    event.preventDefault();
    return;
  }
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  context.left = true;
  clearPendingInvite();
}

/** @param {InviteContext} context */
async function loadInvitation(context) {
  if (context.loading || context.left || context.action !== 'idle' || context.acceptance) {
    return;
  }
  context.loading = true;
  context.invitation = null;
  showLoading();
  renderAuth(context);
  try {
    if (!context.uri || !context.reader) {
      clearPendingInvite();
      showError(
        'This invitation link is invalid. Ask the sender for the full invitation link.',
        false,
      );
      return;
    }
    const invitation = await context.reader.getRecord(context.uri);
    checkInvitationRecord(invitation, context.uri);
    const challengerDid = /** @type {NonNullable<ReturnType<typeof parseAtUri>>} */ (
      parseAtUri(context.uri)
    ).did;
    const profile = await readProfile(challengerDid);
    if (context.left) {
      return;
    }
    context.invitation = invitation;
    context.board?.destroy();
    context.board = renderInvitation(invitation.value, challengerDid, profile);
    renderAuth(context);
  } catch (error) {
    if (!context.left) {
      const { code } = asCodedError(error);
      showError(
        LOAD_ERRORS[code] ?? 'Could not load the invitation. Please try again.',
        code !== 'InvalidRecord' && code !== 'RecordNotFound',
      );
    }
  } finally {
    context.loading = false;
  }
}

/** @param {InviteContext} context */
async function restoreSession(context) {
  try {
    context.session = await initAuth();
  } catch (error) {
    context.error =
      asCodedError(error).code === 'ScopeNotGranted'
        ? 'Knightsky needs permission to save your acceptance. Please sign in again.'
        : 'Could not complete sign in. Please try again.';
  } finally {
    context.checking = false;
    if (context.restoreUrl && context.uri && !context.left) {
      // Let the SDK consume its callback first; preserve any fragment it has not consumed.
      const url = new URL(window.location.href);
      url.searchParams.set('game', context.uri);
      window.history.replaceState(null, '', url.href);
    }
    renderAuth(context);
  }
  const did = context.session?.sub;
  if (did && !context.left) {
    const profile = await readProfile(did);
    if (context.session?.sub === did && !context.left) {
      context.account = profile ? `@${profile.handle}` : did;
      renderAuth(context);
    }
  }
}

/**
 * The Play page opened on one game. Play selects a game by its invitation URI, which is also the
 * game ID.
 * @param {string} uri
 */
function playUrl(uri) {
  return `./play.html?game=${encodeURIComponent(uri)}`;
}

/** @param {InviteContext} context */
function renderAuth(context) {
  if (context.left) {
    return;
  }
  const signedIn = Boolean(context.session);
  const busy = context.checking || context.action !== 'idle';
  element('invite-signed-in').hidden = context.checking || !signedIn;
  element('invite-signin-form').hidden = context.checking || signedIn;
  element('invite-account').hidden = !signedIn;
  element('invite-account-handle').textContent = context.account || context.session?.sub || '';
  element('invite-auth-error').textContent = context.error;
  element('invite-auth-status').textContent = actionStatus(context);
  element('invite-account-warning').textContent =
    context.session &&
    context.invitation &&
    context.session.sub !== context.invitation.value.opponent
      ? 'This invitation is for a different account. Choose Not you? to switch accounts.'
      : '';
  const input = /** @type {HTMLInputElement} */ (element('invite-handle'));
  const submit = /** @type {HTMLButtonElement} */ (element('invite-signin'));
  input.disabled = busy || !context.invitation;
  submit.disabled = busy || !context.invitation;
  submit.textContent = context.action === 'signin' ? 'Connecting…' : 'Sign in to continue';
  const switchButton = /** @type {HTMLButtonElement} */ (element('invite-switch-account'));
  switchButton.disabled = busy || Boolean(context.acceptance);
  const accept = /** @type {HTMLButtonElement} */ (element('invite-accept'));
  accept.disabled = !canAccept(context);
  accept.setAttribute('aria-busy', String(context.action === 'accept'));
  accept.textContent =
    context.action === 'accept'
      ? 'Accepting…'
      : context.acceptance?.value.status === 'ended'
        ? 'Game finished'
        : context.acceptance
          ? 'Accepted'
          : 'Accept and play';
  const decline = element('invite-decline');
  decline.hidden = Boolean(context.acceptance);
  const play = element('invite-play');
  play.hidden = !context.acceptance || context.acceptance.value.status === 'ended';
  if (context.uri) {
    play.setAttribute('href', playUrl(context.uri));
  }
  decline.setAttribute(
    'aria-disabled',
    String(context.action === 'accept' || Boolean(context.acceptance)),
  );
}

/** @param {InviteContext} context */
function actionStatus(context) {
  if (context.checking) {
    return 'Checking your session…';
  }
  if (context.action !== 'idle') {
    return { signin: 'Connecting…', switch: 'Switching account…', accept: 'Accepting…' }[
      context.action
    ];
  }
  if (context.acceptance?.value.status === 'ended') {
    return 'This game has finished. Your saved game record is already marked as finished.';
  }
  return context.acceptance ? 'Invitation accepted. Your acceptance is saved to your account.' : '';
}

/** @param {InviteContext} context */
function canAccept(context) {
  return Boolean(
    !context.left &&
    !context.checking &&
    context.action === 'idle' &&
    !context.acceptance &&
    context.session &&
    context.invitation &&
    context.session.sub === context.invitation.value.opponent,
  );
}

/**
 * Saves the acceptance, then opens the game on the Play page. A finished game stays here, where the
 * status line says it is over.
 * @param {InviteContext} context
 */
async function acceptInvitation(context) {
  const { session, invitation } = context;
  if (!session || !invitation || !canAccept(context)) {
    return;
  }
  context.error = '';
  context.action = 'accept';
  renderAuth(context);
  try {
    if (await isDeleted(context)) {
      if (!context.left) {
        context.invitation = null;
        showError(LOAD_ERRORS.RecordNotFound, false);
      }
      return;
    }
    if (context.left || context.session?.sub !== session.sub) {
      return; // left or signed out during the check, so nothing is written
    }
    const acceptance = await createRecordWriter(session).acceptInvite(invitation);
    if (!context.left && context.session?.sub === session.sub) {
      // Keep our saved record separate from context.uri, the shared invitation/game ID.
      context.acceptance = acceptance;
      clearPendingInvite();
      if (acceptance.value.status !== 'ended') {
        // replace, so Back from the game skips the answered invitation.
        window.location.replace(playUrl(invitation.uri));
      }
    }
  } catch (error) {
    if (!context.left && context.session?.sub === session.sub) {
      // A lost response may follow a successful write; the shared writer makes retry safe.
      context.error =
        ACCEPT_ERRORS[asCodedError(error).code] ??
        'Could not confirm acceptance. Please try again.';
    }
  } finally {
    context.action = 'idle';
    renderAuth(context);
  }
}

/**
 * #225: whether the invitation was cancelled since this page loaded it. Only a missing record
 * counts: if the inviter's server can't be reached, a game I already accepted can still be opened.
 * @param {InviteContext} context
 */
async function isDeleted({ reader, uri }) {
  try {
    if (reader && uri) {
      await reader.getRecord(uri);
    }
    return false;
  } catch (error) {
    return asCodedError(error).code === 'RecordNotFound';
  }
}

/** @param {InviteContext} context @param {Event} event */
async function startSignIn(context, event) {
  event.preventDefault();
  if (
    context.checking ||
    context.action !== 'idle' ||
    !context.invitation ||
    context.session ||
    !context.uri ||
    context.left
  ) {
    return;
  }
  const input = /** @type {HTMLInputElement} */ (element('invite-handle'));
  const handle = input.value.trim().replace(/^@/, '');
  if (!handle) {
    context.error = 'Enter your handle to continue.';
    renderAuth(context);
    input.focus();
    return;
  }
  if (!savePendingInvite(context.uri)) {
    context.error =
      'Could not save the invitation for sign-in. Allow browser storage and try again.';
    renderAuth(context);
    return;
  }
  context.error = '';
  context.action = 'signin';
  renderAuth(context);
  try {
    await signIn(handle);
  } catch {
    context.action = 'idle';
    context.error = 'Could not sign in. Check your handle or connection and try again.';
    renderAuth(context);
  }
}

/** @param {InviteContext} context */
async function switchAccount(context) {
  if (
    !context.session ||
    context.acceptance ||
    context.checking ||
    context.action !== 'idle' ||
    !context.uri ||
    context.left
  ) {
    return;
  }
  if (!savePendingInvite(context.uri)) {
    context.error =
      'Could not save the invitation for account switching. Allow browser storage and try again.';
    renderAuth(context);
    return;
  }
  context.error = '';
  context.action = 'switch';
  renderAuth(context);
  try {
    await signOut(context.session);
    context.session = undefined;
    context.account = '';
  } catch {
    // The SDK can delete the local session even when remote sign-out fails.
    context.error = 'Sign out could not be fully confirmed. Please try again.';
  } finally {
    context.action = 'idle';
    renderAuth(context);
    if (!context.session && !context.left) {
      element('invite-handle').focus();
    }
  }
}

/**
 * Checks public data with the shared schema; an acceptance record is not an invitation.
 * Game progress is deliberately left to acceptInvite, which can reopen an existing acceptance.
 * @param {import('../../atproto/pds.js').FetchedRecord} invitation
 * @param {string} uri
 */
function checkInvitationRecord(invitation, uri) {
  try {
    if (
      invitation?.uri !== uri ||
      typeof invitation.cid !== 'string' ||
      !invitation.cid ||
      invitation.value?.challenge !== undefined
    ) {
      throw new Error('Not an invitation record');
    }
    lexicons.assertValidRecord(GAME, invitation.value);
  } catch (cause) {
    throw codedError('InvalidRecord', LOAD_ERRORS.InvalidRecord, { cause });
  }
}

/** @param {string} did */
async function readProfile(did) {
  try {
    const profile = await getProfile(did);
    const handle = typeof profile?.handle === 'string' ? profile.handle.trim() : '';
    if (!handle) {
      return null;
    }
    const displayName = typeof profile.displayName === 'string' ? profile.displayName.trim() : '';
    return { handle, displayName };
  } catch {
    return null;
  }
}

function showLoading() {
  element('invite-loading').hidden = false;
  element('invite-error-panel').hidden = true;
  element('invite-content').hidden = true;
  element('invite-profile-warning').hidden = true;
  const retry = /** @type {HTMLButtonElement} */ (element('invite-retry'));
  retry.hidden = true;
  retry.disabled = true;
  element('invite-view').setAttribute('aria-busy', 'true');
}

/** @param {string} message @param {boolean} canRetry */
function showError(message, canRetry) {
  element('invite-loading').hidden = true;
  element('invite-content').hidden = true;
  element('invite-error-panel').hidden = false;
  element('invite-error').textContent = message;
  const retry = /** @type {HTMLButtonElement} */ (element('invite-retry'));
  retry.hidden = !canRetry;
  retry.disabled = false;
  element('invite-view').setAttribute('aria-busy', 'false');
}

/**
 * @param {any} value a game record checked against the shared schema
 * @param {string} challengerDid
 * @param {{ handle: string, displayName: string } | null} profile
 */
function renderInvitation(value, challengerDid, profile) {
  const color = value.color === 'white' ? 'black' : 'white';
  const colorLabel = color === 'white' ? 'White' : 'Black';
  const name = profile?.displayName || profile?.handle || 'Inviting player';
  // Display names have no separate first-name field; use their first word in the heading.
  const challengeName = profile?.displayName ? profile.displayName.split(/\s+/)[0] : name;
  element('inviter-name').textContent = name;
  element('inviter-handle').textContent = profile ? `@${profile.handle}` : challengerDid;
  element('invite-avatar').textContent = profile ? Array.from(name)[0].toUpperCase() : '?';
  element('invite-title').textContent = profile
    ? `${challengeName} challenged you to a game`
    : 'You’ve been invited to a game';
  element('invite-color').textContent = colorLabel;
  element('invite-time-control').textContent = formatTimeControl(value.clock);
  element('invite-board-caption').textContent = `Starting position from ${colorLabel}’s side`;
  const boardElement = element('invite-board');
  boardElement.setAttribute(
    'aria-label',
    `Starting chess position, shown from ${colorLabel}’s side`,
  );

  const warning = element('invite-profile-warning');
  warning.textContent = profile
    ? ''
    : 'The player’s profile could not be loaded. Their account ID is shown instead.';
  warning.hidden = profile !== null;
  element('invite-loading').hidden = true;
  element('invite-content').hidden = false;
  element('invite-view').setAttribute('aria-busy', 'false');

  return Chessground(boardElement, {
    orientation: color,
    viewOnly: true,
    coordinates: false,
    drawable: { enabled: false, visible: false },
    animation: { enabled: false },
  });
}

/** @param {{ initialMs: number, incrementMs: number } | undefined} clock */
function formatTimeControl(clock) {
  if (!clock) {
    return 'No time limit';
  }
  const minutes = Math.floor(clock.initialMs / 60000);
  const seconds = (clock.initialMs % 60000) / 1000;
  const initial = minutes ? `${minutes} min${seconds ? ` ${seconds} sec` : ''}` : `${seconds} sec`;
  return clock.incrementMs
    ? `${initial} + ${clock.incrementMs / 1000} sec per move`
    : `${initial}, no increment`;
}
