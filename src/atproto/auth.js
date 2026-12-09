// @ts-check
/// <reference types="vite/client" />
/**
 * auth.js — AT Protocol login (OAuth) for the browser.
 *
 * The app is a public client: there is no server and no secret. The library
 * handles PKCE, DPoP and token storage (IndexedDB), and remembers the last
 * session, so a page refresh keeps the player signed in.
 *
 * Locally (http://127.0.0.1) the library uses ATProto's loopback client, so no
 * metadata file is needed. When deployed, the client_id is the URL of the
 * client-metadata.json that vite.config.js generates from SITE_URL.
 */
import {
  BrowserOAuthClient,
  atprotoLoopbackClientMetadata,
  buildLoopbackClientId,
} from '@atproto/oauth-client-browser';
import { codedError } from './pds.js';
import { OAUTH_SCOPE } from './scope.js';

/** Resolves handles to DIDs. The PDS is found from the DID afterwards. */
const HANDLE_RESOLVER = 'https://bsky.social';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** @type {Promise<BrowserOAuthClient> | null} */
let clientPromise = null;

/** @type {(sub: string, cause: unknown) => void} */
let onDeleted = () => {};

function getClient() {
  const options = {
    handleResolver: HANDLE_RESOLVER,
    /** @param {string} sub @param {unknown} cause */
    onSessionDeleted: (sub, cause) => onDeleted(sub, cause),
  };
  clientPromise ??= (
    LOOPBACK_HOSTS.includes(location.hostname)
      ? Promise.resolve(new BrowserOAuthClient({ ...options, clientMetadata: loopbackMetadata() }))
      : BrowserOAuthClient.load({
          clientId: new URL(`${import.meta.env.BASE_URL}client-metadata.json`, location.origin)
            .href,
          ...options,
        })
  ).catch((error) => {
    clientPromise = null;
    throw error;
  });
  return clientPromise;
}

// The loopback client's scope is read from its client ID, and the library's default is only `atproto`.
function loopbackMetadata() {
  const clientId = `${buildLoopbackClientId({ hostname: location.hostname, port: location.port, pathname: import.meta.env.BASE_URL })}&scope=${encodeURIComponent(OAUTH_SCOPE)}`;
  return atprotoLoopbackClientMetadata(/** @type {`http://localhost${string}`} */ (clientId));
}

/**
 * Gets the signed-in session on page load, by completing a sign-in redirect or restoring the
 * saved session. Call it once per page load.
 *
 * @returns {Promise<import('@atproto/oauth-client-browser').OAuthSession | undefined>}
 *   The session, or undefined when nobody is signed in.
 * @throws {import('./pds.js').CodedError} ScopeNotGranted if the session lacks OAUTH_SCOPE; it is
 *   signed out first.
 */
export async function initAuth() {
  const client = await getClient();
  const session = (await client.init())?.session;
  if (session && !grantsScope((await session.getTokenInfo(false)).scope)) {
    // Sessions from before the scope was widened can't write, so they're dropped.
    // signOut can still throw (e.g. a storage error); that must not hide the error below.
    await session.signOut().catch(() => {});
    throw codedError(
      'ScopeNotGranted',
      'Knightsky has insufficient permissions for operation, please sign in again.',
    );
  }
  return session;
}

/**
 * Whether the scopes the PDS granted include every scope in OAUTH_SCOPE.
 *
 * @param {string | undefined} granted space-separated
 */
function grantsScope(granted) {
  const scopes = new Set(granted?.split(' '));
  return OAUTH_SCOPE.split(' ').every((scope) => scopes.has(scope));
}

/**
 * Sends the browser to the player's PDS to approve the login. Never returns
 * normally: the page navigates away and comes back through initAuth().
 *
 * @param {string} handle - e.g. "alice.bsky.social"
 */
export async function signIn(handle) {
  const client = await getClient();
  await client.signInRedirect(handle);
}

/**
 * Looks up a player's public profile. The session only carries the DID, so
 * this asks Bluesky's public AppView, which needs no login.
 *
 * @param {string} did a DID, or a handle such as "alice.bsky.social"
 * @returns {Promise<{ did: string, handle: string, displayName?: string, avatar?: string }>}
 *   `avatar` is the URL of their picture.
 */
export async function getProfile(did) {
  const url = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Profile lookup failed (${response.status})`);
  }
  return response.json();
}

/**
 * @param {import('@atproto/oauth-client-browser').OAuthSession} session
 */
export async function signOut(session) {
  await session.signOut();
}

/**
 * Called when the library deletes a session: sign out in another tab, revoked or expired tokens.
 * @param { (sub: string, cause: unknown) => void} callback
 */
export function onSessionDeleted(callback) {
  onDeleted = callback;
}
