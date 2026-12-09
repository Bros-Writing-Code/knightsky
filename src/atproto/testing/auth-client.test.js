import { afterEach, expect, it, vi } from 'vitest';

const { load, buildLoopbackClientId, atprotoLoopbackClientMetadata, clients } = vi.hoisted(() => ({
  load: vi.fn(),
  buildLoopbackClientId: vi.fn(),
  atprotoLoopbackClientMetadata: vi.fn(),
  clients: [],
}));
vi.mock('@atproto/oauth-client-browser', () => ({
  BrowserOAuthClient: class {
    static load = load;
    constructor(options) {
      clients.push(options);
    }
    async init() {
      return undefined;
    }
  },
  buildLoopbackClientId,
  atprotoLoopbackClientMetadata,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.resetAllMocks();
  clients.length = 0;
});

it('uses the root callback for the loopback client on a page below the root', async () => {
  vi.stubGlobal('location', {
    hostname: '127.0.0.1',
    port: '5173',
    pathname: '/knightsky/my-games.html',
    origin: 'http://127.0.0.1:5173',
  });
  buildLoopbackClientId.mockReturnValue(
    'http://localhost?redirect_uri=http%3A%2F%2F127.0.0.1%3A5173%2F',
  );
  atprotoLoopbackClientMetadata.mockReturnValue({ scope: 'test' });
  const { initAuth } = await import('../auth.js');
  await initAuth();
  expect(buildLoopbackClientId).toHaveBeenCalledWith({
    hostname: '127.0.0.1',
    port: '5173',
    pathname: '/',
  });
  expect(atprotoLoopbackClientMetadata).toHaveBeenCalledWith(expect.stringContaining('&scope='));
  expect(clients[0].clientMetadata).toEqual({ scope: 'test' });
});

it('retries loading client metadata after a temporary failure', async () => {
  vi.stubGlobal('location', { hostname: 'example.com', origin: 'https://example.com' });
  const { OAUTH_SCOPE } = await import('../scope.js');
  const session = {
    sub: 'did:example:alice',
    getTokenInfo: vi.fn().mockResolvedValue({ scope: OAUTH_SCOPE }),
  };
  const client = { init: vi.fn().mockResolvedValue({ session }) };
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(client);
  const { initAuth } = await import('../auth.js');
  await expect(initAuth()).rejects.toThrow('offline');
  await expect(initAuth()).resolves.toEqual(session);
  expect(load).toHaveBeenCalledTimes(2);
});
