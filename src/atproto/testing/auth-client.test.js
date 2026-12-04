import { afterEach, expect, it, vi } from 'vitest';

const { load, buildLoopbackClientId } = vi.hoisted(() => ({
  load: vi.fn(),
  buildLoopbackClientId: vi.fn(),
}));
vi.mock('@atproto/oauth-client-browser', () => ({
  BrowserOAuthClient: { load },
  buildLoopbackClientId,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.resetAllMocks();
});

it('uses the root callback for the loopback client on the home page', async () => {
  vi.stubGlobal('location', {
    hostname: '127.0.0.1',
    port: '5173',
    pathname: '/home.html',
    origin: 'http://127.0.0.1:5173',
  });
  buildLoopbackClientId.mockReturnValue(
    'http://localhost?redirect_uri=http%3A%2F%2F127.0.0.1%3A5173%2F',
  );
  load.mockResolvedValue({ init: vi.fn().mockResolvedValue(undefined) });
  const { initAuth } = await import('../auth.js');
  await initAuth();
  expect(buildLoopbackClientId).toHaveBeenCalledWith({
    hostname: '127.0.0.1',
    port: '5173',
    pathname: '/',
  });
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ clientId: expect.stringContaining('redirect_uri=') }),
  );
});

it('retries loading client metadata after a temporary failure', async () => {
  vi.stubGlobal('location', { hostname: 'example.com', origin: 'https://example.com' });
  const client = { init: vi.fn().mockResolvedValue({ session: { sub: 'did:example:alice' } }) };
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(client);
  const { initAuth } = await import('../auth.js');
  await expect(initAuth()).rejects.toThrow('offline');
  await expect(initAuth()).resolves.toEqual({ sub: 'did:example:alice' });
  expect(load).toHaveBeenCalledTimes(2);
});
