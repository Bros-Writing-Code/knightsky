import { describe, expect, it } from 'vitest';
import { findMutuals } from '../mutuals.js';

const ME = 'did:plc:me';
/** @param {string} name */
const account = (name) => ({ did: `did:plc:${name}`, handle: `${name}.bsky.social` });

/**
 * A fake AppView: `pages[method]` is a list of pages, each a list of accounts; every page but the
 * last points to the next with a cursor. Records each requested URL in `calls`.
 *
 * @param {Record<string, any[][]>} pages
 */
function fakeAppView(pages) {
  /** @type {URL[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const fetch = async (href) => {
    const url = new URL(String(href));
    calls.push(url);
    const method = url.pathname.split('/').pop() ?? '';
    const index = Number(url.searchParams.get('cursor') ?? 0);
    const list = pages[method]?.[index] ?? [];
    const field = method === 'app.bsky.graph.getFollows' ? 'follows' : 'followers';
    const cursor = index + 1 < (pages[method]?.length ?? 0) ? String(index + 1) : undefined;
    return Response.json({ [field]: list, ...(cursor ? { cursor } : {}) });
  };
  return { fetch, calls };
}

describe('findMutuals (#70)', () => {
  it('returns accounts that I follow and that follow me back', async () => {
    const { fetch } = fakeAppView({
      'app.bsky.graph.getFollows': [[account('bob'), account('carol'), account('dave')]],
      'app.bsky.graph.getFollowers': [[account('carol'), account('erin'), account('bob')]],
    });
    expect(await findMutuals(ME, { fetch })).toEqual([account('carol'), account('bob')]);
  });

  it('reads every page of both lists', async () => {
    const { fetch, calls } = fakeAppView({
      'app.bsky.graph.getFollows': [[account('bob')], [account('carol')]],
      'app.bsky.graph.getFollowers': [[account('erin')], [account('carol'), account('bob')]],
    });
    expect(await findMutuals(ME, { fetch })).toEqual([account('carol'), account('bob')]);
    expect(calls).toHaveLength(4);
    expect(calls[0].searchParams.get('actor')).toBe(ME);
    expect(calls[1].searchParams.get('cursor')).toBe('1');
  });

  it('stops at limit mutuals', async () => {
    const people = ['a', 'b', 'c', 'd'].map(account);
    const { fetch } = fakeAppView({
      'app.bsky.graph.getFollows': [people],
      'app.bsky.graph.getFollowers': [people],
    });
    expect(await findMutuals(ME, { fetch, limit: 2 })).toEqual(people.slice(0, 2));
  });

  it('reads at most maxPages pages of each list', async () => {
    const { fetch, calls } = fakeAppView({
      'app.bsky.graph.getFollows': [[account('a')], [account('b')], [account('c')]],
      'app.bsky.graph.getFollowers': [[account('c')], [account('b')], [account('a')]],
    });
    // Only the first page of each list: I follow a, and c follows me, so no mutual is found.
    expect(await findMutuals(ME, { fetch, maxPages: 1 })).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it('stops when the server repeats a cursor', async () => {
    let calls = 0;
    /** @type {typeof fetch} */
    const fetch = async (href) => {
      calls += 1;
      const field = String(href).includes('getFollows?') ? 'follows' : 'followers';
      return Response.json({ [field]: [account('bob')], cursor: 'same' });
    };
    expect(await findMutuals(ME, { fetch })).toEqual([account('bob')]);
    expect(calls).toBe(4); // two pages of each list: the second repeats the cursor
  });

  it('skips malformed entries and keeps display names', async () => {
    const named = { ...account('bob'), displayName: 'Bob' };
    const { fetch } = fakeAppView({
      'app.bsky.graph.getFollows': [
        [named, { did: 'not a did', handle: 'x' }, { did: 'did:plc:y' }],
      ],
      'app.bsky.graph.getFollowers': [[{ did: 'not a did', handle: 'x' }, named, null]],
    });
    expect(await findMutuals(ME, { fetch })).toEqual([named]);
  });

  it('rejects a value that is not a DID', async () => {
    await expect(findMutuals('alice.bsky.social')).rejects.toMatchObject({ code: 'InvalidDid' });
  });

  it('turns failures into coded errors', async () => {
    const status = (/** @type {number} */ code) => async () => new Response('', { status: code });
    await expect(findMutuals(ME, { fetch: status(429) })).rejects.toMatchObject({
      code: 'RateLimited',
    });
    await expect(findMutuals(ME, { fetch: status(500) })).rejects.toMatchObject({
      code: 'HttpError',
      status: 500,
    });
    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(findMutuals(ME, { fetch: offline })).rejects.toMatchObject({
      code: 'NetworkError',
    });
  });
});
