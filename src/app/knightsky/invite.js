// @ts-check
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { getProfile } from '../../atproto/auth.js';
import { lexicons } from '../../atproto/lexicons.js';
import { GAME, asCodedError, codedError, createPdsReader, parseAtUri } from '../../atproto/pds.js';
import { parseInviteLink } from '../../atproto/records.js';
import './invite.css';

/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Record<string, string>} */
const LOAD_ERRORS = {
  InvalidRecord: 'This link does not contain a usable invitation.',
  RecordNotFound: 'This invitation could not be found. It may have been removed.',
  NetworkError:
    'Could not reach the inviting player’s server. Check your connection and try again.',
  PdsResolutionFailed: 'Could not find the inviting player’s server. Please try again.',
  RateLimited: 'The player’s server is limiting requests. Wait a moment, then try again.',
};

/** Loads public invitation details and a read-only starting-position preview, without signing in. */
export async function mountInvite() {
  element('login-view').hidden = true;
  element('invite-view').hidden = false;
  document.title = 'Knightsky — Game invitation';

  const uri = parseInviteLink(window.location.href);
  const challengerDid = uri ? parseAtUri(uri)?.did : undefined;
  const reader = uri && challengerDid ? createPdsReader() : null;
  element('invite-retry').addEventListener('click', load);
  await load();

  async function load() {
    showLoading();
    if (!uri || !challengerDid || !reader) {
      showError(
        'This invitation link is invalid. Ask the sender for the full invitation link.',
        false,
      );
      return;
    }
    try {
      const invitation = await reader.getRecord(uri);
      checkInvitationRecord(invitation, uri);
      const profile = await readProfile(challengerDid);
      renderInvitation(invitation.value, challengerDid, profile);
    } catch (error) {
      const { code } = asCodedError(error);
      showError(
        LOAD_ERRORS[code] ?? 'Could not load the invitation. Please try again.',
        code !== 'InvalidRecord' && code !== 'RecordNotFound',
      );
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
  element('inviter-name').textContent = name;
  element('inviter-handle').textContent = profile ? `@${profile.handle}` : challengerDid;
  element('invite-avatar').textContent = profile ? Array.from(name)[0].toUpperCase() : '?';
  element('invite-title').textContent = profile
    ? `${name} challenged you to a game`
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

  Chessground(boardElement, {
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
