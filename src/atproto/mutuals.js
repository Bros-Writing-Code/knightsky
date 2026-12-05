// @ts-check
/**
 * mutuals.js — finds a player's Bluesky mutuals (accounts they follow that follow them back),
 * the friends for the friend leaderboard (#70, #74). Reads Bluesky's public AppView, so it needs
 * no sign in. Responses are untrusted: malformed entries are skipped, and paging stops on a
 * repeated cursor or after `maxPages`, so a misbehaving server can't make it spin.
 */
import { DID, codedError } from './pds.js';

const APPVIEW = 'https://public.api.bsky.app/xrpc/';
/** The most accounts the AppView returns per page. */
const PAGE_LIMIT = 100;

/**
 * @typedef {{ did: string, handle: string, displayName?: string }} Mutual
 * @typedef {{ fetch?: typeof fetch, signal?: AbortSignal, limit?: number, maxPages?: number }} MutualsOptions
 */

/**
 * The accounts `did` follows that also follow `did` back, in the order Bluesky lists followers
 * (newest first). Reads up to `maxPages` pages of each list, so for accounts with more than
 * `maxPages × 100` follows or followers some mutuals may be missed; `limit` caps the result,
 * because the leaderboard reads every mutual's games.
 *
 * @param {string} did
 * @param {MutualsOptions} [options] `limit` defaults to 50 mutuals, `maxPages` to 10 pages
 * @returns {Promise<Mutual[]>}
 * @example await findMutuals('did:plc:alice') // [{ did: 'did:plc:bob', handle: 'bob.bsky.social' }]
 */
export async function findMutuals(did, options = {}) {
  if (typeof did !== 'string' || !DID.test(did)) {
    throw codedError('InvalidDid', `${did} is not a DID`);
  }
  const { limit = 50 } = options;
  /** @type {Set<string>} */
  const following = new Set();
  for await (const account of accounts('app.bsky.graph.getFollows', 'follows', did, options)) {
    following.add(account.did);
  }
  /** @type {Mutual[]} */
  const mutuals = [];
  const seen = new Set();
  for await (const account of accounts('app.bsky.graph.getFollowers', 'followers', did, options)) {
    if (mutuals.length >= limit) {
      break;
    }
    if (following.has(account.did) && !seen.has(account.did)) {
      seen.add(account.did);
      mutuals.push(account);
    }
  }
  return mutuals;
}

/**
 * Yields the accounts in one of `did`'s follow lists, page by page.
 *
 * @param {string} method 'app.bsky.graph.getFollows' or 'app.bsky.graph.getFollowers'
 * @param {'follows' | 'followers'} field where the response lists the accounts
 * @param {string} did
 * @param {MutualsOptions} options
 * @returns {AsyncGenerator<Mutual>}
 */
async function* accounts(method, field, did, { fetch = globalThis.fetch, signal, maxPages = 10 }) {
  /** @type {string | undefined} */
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    const url = new URL(method, APPVIEW);
    url.searchParams.set('actor', did);
    url.searchParams.set('limit', String(PAGE_LIMIT));
    if (cursor) {
      url.searchParams.set('cursor', cursor);
    }
    const body = await getJson(fetch, url, signal);
    const list = Array.isArray(body?.[field]) ? body[field] : [];
    for (const entry of list) {
      const account = toMutual(entry);
      if (account) {
        yield account;
      }
    }
    const next = list.length && typeof body.cursor === 'string' ? body.cursor : undefined;
    if (!next || next === cursor) {
      return;
    }
    cursor = next;
  }
}

/**
 * Fetches `url` and returns its JSON body, turning failures into CodedErrors the UI can read.
 *
 * @param {typeof fetch} fetch
 * @param {URL} url
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<any>}
 */
async function getJson(fetch, url, signal) {
  let response;
  try {
    response = await fetch(url.href, { signal });
  } catch (cause) {
    throw codedError('NetworkError', 'Could not reach Bluesky', { cause });
  }
  if (response.status === 429) {
    throw codedError('RateLimited', 'Bluesky is rate limiting requests', { status: 429 });
  }
  if (!response.ok) {
    throw codedError('HttpError', `Bluesky returned ${response.status}`, {
      status: response.status,
    });
  }
  return response.json();
}

/**
 * The fields the leaderboard needs from one untrusted account entry, or null if it is malformed.
 *
 * @param {any} entry
 * @returns {Mutual | null}
 */
function toMutual(entry) {
  if (typeof entry?.did !== 'string' || !DID.test(entry.did) || typeof entry.handle !== 'string') {
    return null;
  }
  return typeof entry.displayName === 'string' && entry.displayName !== ''
    ? { did: entry.did, handle: entry.handle, displayName: entry.displayName }
    : { did: entry.did, handle: entry.handle };
}
