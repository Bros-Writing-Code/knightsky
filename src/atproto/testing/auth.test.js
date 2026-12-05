import { afterEach, describe, expect, it, vi } from 'vitest';
import { OAUTH_SCOPE } from '../scope.js';

// BrowserOAuthClient needs a browser, so a fake replaces it: it records the options auth.js
// builds it with, and its init() restores `fake.session`.
const fake = vi.hoisted(() => ({ clients: [], session: undefined }));
vi.mock('@atproto/oauth-client-browser', async (importOriginal) => ({
  ...(await importOriginal()),
  BrowserOAuthClient: class {
    constructor(options) {
      this.options = options;
      fake.clients.push(this);
    }
    async init() {
      return fake.session && { session: fake.session };
    }
  },
}));

const { getProfile } = await import('../auth.js');

const DID = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getProfile', () => {
  it('returns the profile and asks the public AppView for the encoded DID', async () => {
    const profile = { handle: 'alice.bsky.social', displayName: 'Alice' };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => profile });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getProfile(DID)).resolves.toEqual(profile);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(DID)}`,
    );
  });

  it('throws with the HTTP status when the lookup fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400 }));

    await expect(getProfile(DID)).rejects.toThrow('Profile lookup failed (400)');
  });

  it('passes on a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(getProfile(DID)).rejects.toThrow('Failed to fetch');
  });
});

describe('initAuth', () => {
  /** auth.js caches its client, so each test loads a fresh copy on a local dev URL. */
  async function initAuth(session) {
    vi.stubGlobal('location', new URL('http://127.0.0.1:5173/'));
    fake.clients.length = 0;
    fake.session = session;
    vi.resetModules();
    return (await import('../auth.js')).initAuth();
  }

  function sessionWith(scope, signOut = vi.fn(async () => {})) {
    return { getTokenInfo: vi.fn(async () => ({ scope })), signOut };
  }

  it('asks the local dev client for the app scope and redirects back to the dev server', async () => {
    await initAuth(undefined);
    expect(fake.clients[0].options.clientMetadata).toMatchObject({
      scope: OAUTH_SCOPE,
      redirect_uris: ['http://127.0.0.1:5173/'],
    });
  });

  it('keeps a saved session that has the app scope, in any order', async () => {
    const session = sessionWith(OAUTH_SCOPE.split(' ').reverse().join(' '));
    await expect(initAuth(session)).resolves.toBe(session);
    expect(session.getTokenInfo).toHaveBeenCalledWith(false);
    expect(session.signOut).not.toHaveBeenCalled();
  });

  it('signs out a session without the app scope and asks the player to sign in again', async () => {
    const session = sessionWith('atproto');
    await expect(initAuth(session)).rejects.toMatchObject({
      code: 'ScopeNotGranted',
      message: 'Knightsky has insufficient permissions for operation, please sign in again.',
    });
    expect(session.signOut).toHaveBeenCalled();
  });

  it('reports ScopeNotGranted even when sign-out throws', async () => {
    const session = sessionWith('atproto', vi.fn().mockRejectedValue(new Error('storage error')));
    await expect(initAuth(session)).rejects.toMatchObject({ code: 'ScopeNotGranted' });
  });
});
