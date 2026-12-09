// @ts-check
// A fake signed-in player for the browser tests. A real sign-in sends the browser to the player's
// server to type a password, so instead the page is given a stand-in for src/atproto/auth.js whose
// initAuth() returns a session for PLAYER. Every other module runs as it does for a real player.
// The requests that session makes are answered here too, so no test reaches a real server.
//
// This only works with the dev server, which serves auth.js as a file of its own.

import { Buffer } from 'node:buffer';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('@playwright/test').Route} Route */

/** The signed-in player. A did:plc is "did:plc:" and 24 base32 characters. */
export const PLAYER = 'did:plc:cccccccccccccccccccccccc';
/** The player's server. Requests to it are answered here, so it never has to exist. */
export const PDS = 'https://pds.example.com';
/** Where the player's Bluesky picture lives, for tests that give them one. */
export const AVATAR = `https://cdn.bsky.app/img/avatar/plain/${PLAYER}/e2e@jpeg`;

/** A 1×1 PNG, for answering the picture request. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/** Browsers refuse cross-origin replies without this, so every faked reply carries it. */
const CORS = { 'access-control-allow-origin': '*' };

/**
 * The stand-in for src/atproto/auth.js. It has the same exports. getProfile is a copy of the real
 * one, so tests answer the profile lookup like any other request. Signing out is remembered for
 * the tab (in sessionStorage), so the page it goes to finds nobody signed in, as after a real
 * sign-out.
 */
const FAKE_AUTH = `
const SIGNED_OUT = 'e2e.signedOut';
const session = {
  sub: ${JSON.stringify(PLAYER)},
  fetchHandler: (path, init) => fetch(new URL(path, ${JSON.stringify(PDS)}), init),
  signOut: async () => sessionStorage.setItem(SIGNED_OUT, 'yes'),
};
export async function initAuth() {
  return sessionStorage.getItem(SIGNED_OUT) ? undefined : session;
}
export async function signIn() {
  throw new Error('signIn is not available in the e2e tests');
}
export async function getProfile(did) {
  const url = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=' +
    encodeURIComponent(did);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Profile lookup failed (' + response.status + ')');
  }
  return response.json();
}
export async function signOut(s) {
  await s.signOut();
}
export function onSessionDeleted() {}
`;

/**
 * Answers a request with JSON.
 *
 * @param {Route} route
 * @param {unknown} body
 * @param {number} [status]
 */
function json(route, body, status = 200) {
  return route.fulfill({
    status,
    headers: CORS,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/**
 * Signs the page in as PLAYER before it opens: swaps in the fake auth.js, answers DID lookups and
 * the players' server, and keeps the live-update connection (Jetstream) quiet.
 * The Bluesky profile is left to answerProfile, so a test can make it fail.
 *
 * The server holds `records` for the player and anyone else (every DID lives on PDS), and can't
 * be reached at all if `reachable` is false. It only answers reads: no test here writes.
 *
 * @param {Page} page
 * @param {{ records?: StoredRecord[], reachable?: boolean }} [server]
 */
export async function signInAsPlayer(page, { records = [], reachable = true } = {}) {
  // Only on the dev server; the path is /@fs/…/src/atproto/auth.js, maybe with a ?v= query.
  await page.route(/^http:\/\/127\.0\.0\.1:\d+\/.*\/atproto\/auth\.js(\?.*)?$/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_AUTH }),
  );
  // Every DID's document names the same server.
  await page.route(/^https:\/\/plc\.directory\//, (route) =>
    json(route, {
      '@context': ['https://www.w3.org/ns/did/v1'],
      id: decodeURIComponent(new URL(route.request().url()).pathname.slice(1)),
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }],
    }),
  );
  await page.route(`${PDS}/xrpc/**`, (route) =>
    reachable ? answerServer(route, records) : route.abort('connectionrefused'),
  );
  // Not connecting to the server makes Playwright hold the socket open and send nothing.
  await page.routeWebSocket(/^wss:\/\/jetstream/, () => {});
}

/**
 * @typedef {{ uri: string, cid: string, value: Record<string, unknown> }} StoredRecord
 */

/**
 * Answers one read from the fake server, as a real PDS would.
 *
 * @param {Route} route
 * @param {StoredRecord[]} records
 */
function answerServer(route, records) {
  const url = new URL(route.request().url());
  const method = url.pathname.replace('/xrpc/', '');
  const repo = url.searchParams.get('repo');
  const collection = url.searchParams.get('collection');
  if (method === 'com.atproto.repo.listRecords') {
    const prefix = `at://${repo}/${collection}/`;
    // Newest first, as a PDS lists them: record keys sort by the time they were made.
    const found = records
      .filter((r) => r.uri.startsWith(prefix))
      .sort((a, b) => (a.uri < b.uri ? 1 : -1));
    return json(route, { records: found });
  }
  if (method === 'com.atproto.repo.getRecord') {
    const uri = `at://${repo}/${collection}/${url.searchParams.get('rkey')}`;
    const found = records.find((r) => r.uri === uri);
    return found
      ? json(route, found)
      : json(route, { error: 'RecordNotFound', message: 'Could not locate record' }, 400);
  }
  if (method === 'com.atproto.repo.describeRepo') {
    return json(route, {
      did: repo,
      handle: 'ali.bsky.social',
      collections: ['app.knightsky.game'],
    });
  }
  return json(route, { error: 'InvalidRequest', message: `Not faked: ${method}` }, 400);
}

/**
 * Answers Bluesky profile lookups for the players in `profiles`, keyed by DID. Lookups of anyone
 * else are left to other routes, which refuse them unless a test answers them.
 *
 * @param {Page} page
 * @param {Record<string, Profile>} profiles
 */
export async function answerProfiles(page, profiles) {
  await page.route('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?*', (route) => {
    const actor = new URL(route.request().url()).searchParams.get('actor') ?? '';
    const profile = profiles[actor];
    return profile ? json(route, { did: actor, ...profile }) : route.fallback();
  });
}

/**
 * @typedef {{ handle: string, displayName?: string, avatar?: string, description?: string }} Profile
 */

/**
 * Answers the signed-in player's Bluesky profile lookup. Leave it out to make the lookup fail.
 *
 * @param {Page} page
 * @param {Profile} profile
 */
export async function answerProfile(page, profile) {
  await answerProfiles(page, { [PLAYER]: profile });
}

/**
 * Answers the request for the player's picture with a real image, or with a 404 if `found` is
 * false.
 *
 * @param {Page} page
 * @param {{ found?: boolean }} [options]
 */
export async function answerAvatar(page, { found = true } = {}) {
  await page.route(AVATAR, (route) =>
    found
      ? route.fulfill({ contentType: 'image/png', body: PIXEL })
      : route.fulfill({ status: 404, body: '' }),
  );
}
