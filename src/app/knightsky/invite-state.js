// @ts-check
const PENDING_INVITE_KEY = 'knightsky.pendingInvite';

/** Reads the pending invitation URI; the invitation controller validates it before use. */
export function readPendingInvite() {
  try {
    return sessionStorage.getItem(PENDING_INVITE_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Saves the URI before leaving for sign-in.
 * @param {string} uri a validated invitation URI
 * @returns {boolean} whether it was saved
 */
export function savePendingInvite(uri) {
  try {
    sessionStorage.setItem(PENDING_INVITE_KEY, uri);
    return true;
  } catch {
    return false;
  }
}

/** Clears the pending invitation; returns false when browser storage is unavailable. */
export function clearPendingInvite() {
  try {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Matches the fragment callback parameters used by the existing browser OAuth client. */
export function isOAuthCallback() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return params.has('state') && (params.has('code') || params.has('error'));
}
