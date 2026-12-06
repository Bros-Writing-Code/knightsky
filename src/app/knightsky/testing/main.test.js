import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearPendingInvite, readPendingInvite, savePendingInvite } from '../invite-state.js';
import { mountLogin } from '../login.js';

vi.mock('../login.js', () => ({ mountLogin: vi.fn() }));
const { mountInvite } = vi.hoisted(() => ({ mountInvite: vi.fn() }));

let elements;
let storage;
let stored;
const PENDING_KEY = 'knightsky.pendingInvite';
const INVITATION_URI = 'at://did:plc:alice/app.knightsky.game/3m2aaaaaaaa22';
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.doMock('../invite.js', () => ({ mountInvite }));
  elements = {
    'login-view': { hidden: false },
    'invite-view': { hidden: true, setAttribute: vi.fn() },
    'invite-loading': { hidden: false },
    'invite-content': { hidden: true },
    'invite-error-panel': { hidden: true },
    'invite-error': { textContent: '' },
  };
  vi.stubGlobal('document', {
    title: 'Knightsky — Sign in',
    getElementById: (id) => elements[id],
  });
  stored = new Map();
  storage = {
    getItem: vi.fn((key) => stored.get(key) ?? null),
    setItem: vi.fn((key, value) => stored.set(key, value)),
    removeItem: vi.fn((key) => stored.delete(key)),
  };
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('window', { location: { search: '', hash: '' } });
});

afterEach(() => {
  vi.doUnmock('../invite.js');
  vi.unstubAllGlobals();
});

it.each(['', '?theme=dark'])('keeps ordinary login for a visit with query %j', async (search) => {
  window.location.search = search;

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).toHaveBeenCalledTimes(1);
  expect(mountInvite).not.toHaveBeenCalled();
  expect(elements['login-view'].hidden).toBe(false);
  expect(elements['invite-view'].hidden).toBe(true);
  expect(document.title).toBe('Knightsky — Sign in');
});

it.each([
  '?game=at%3A%2F%2Fdid%3Aplc%3Aalice%2Fapp.knightsky.game%2F3m2aaaaaaaa22',
  '?game',
  '?game=',
  '?game=invalid',
])('opens the invitation view without starting login for query %j', async (search) => {
  window.location.search = search;

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).not.toHaveBeenCalled();
  expect(elements['login-view'].hidden).toBe(true);
  expect(elements['invite-view'].hidden).toBe(false);
  expect(elements['invite-loading'].hidden).toBe(false);
  expect(mountInvite).toHaveBeenCalledTimes(1);
  expect(mountInvite).toHaveBeenCalledWith(null);
});

it.each(['#state=oauth-state&code=oauth-code', '#state=oauth-state&error=access_denied'])(
  'restores a pending invitation for callback %j without consuming its fragment',
  async (hash) => {
    stored.set(PENDING_KEY, INVITATION_URI);
    window.location.hash = hash;

    await import('../main.js');
    await vi.dynamicImportSettled();

    expect(mountLogin).not.toHaveBeenCalled();
    expect(mountInvite).toHaveBeenCalledTimes(1);
    expect(mountInvite).toHaveBeenCalledWith(INVITATION_URI);
    expect(elements['invite-view'].hidden).toBe(false);
    expect(window.location.hash).toBe(hash);
    expect(stored.get(PENDING_KEY)).toBe(INVITATION_URI);
    expect(storage.removeItem).not.toHaveBeenCalled();
  },
);

it.each(['', '?theme=dark', '?state=oauth-state&code=oauth-code'])(
  'clears stale invitation state before ordinary login for query %j',
  async (search) => {
    stored.set(PENDING_KEY, INVITATION_URI);
    window.location.search = search;

    await import('../main.js');
    await vi.dynamicImportSettled();

    expect(mountLogin).toHaveBeenCalledTimes(1);
    expect(mountInvite).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(stored.has(PENDING_KEY)).toBe(false);
  },
);

it('keeps a later ordinary sign-in callback out of an abandoned invitation', async () => {
  stored.set(PENDING_KEY, INVITATION_URI);
  await import('../main.js');
  await vi.dynamicImportSettled();
  expect(mountLogin).toHaveBeenCalledTimes(1);
  expect(stored.has(PENDING_KEY)).toBe(false);

  vi.resetModules();
  window.location.hash = '#state=ordinary-signin&code=oauth-code';
  storage.removeItem.mockClear();
  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).toHaveBeenCalledTimes(2);
  expect(mountInvite).not.toHaveBeenCalled();
  expect(storage.removeItem).not.toHaveBeenCalled();
});

it.each(['#code=oauth-code', '#error=access_denied', '#state=oauth-state', '#section'])(
  'does not restore a pending invitation for incomplete callback %j',
  async (hash) => {
    stored.set(PENDING_KEY, INVITATION_URI);
    window.location.hash = hash;

    await import('../main.js');
    await vi.dynamicImportSettled();

    expect(mountLogin).toHaveBeenCalledTimes(1);
    expect(mountInvite).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
  },
);

it.each([null, ''])('leaves callbacks without a pending invitation %j to login', async (uri) => {
  if (uri !== null) {
    stored.set(PENDING_KEY, uri);
  }
  window.location.hash = '#state=oauth-state&code=oauth-code';

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).toHaveBeenCalledTimes(1);
  expect(mountInvite).not.toHaveBeenCalled();
});

it.each(['?game=preview', '?game=', `?game=${encodeURIComponent(INVITATION_URI)}`])(
  'gives an explicit invitation precedence over an older pending callback for %j',
  async (search) => {
    stored.set(PENDING_KEY, 'at://did:plc:older/app.knightsky.game/3m2aaaaaaaa22');
    window.location.search = search;
    window.location.hash = '#state=oauth-state&code=oauth-code';

    await import('../main.js');
    await vi.dynamicImportSettled();

    expect(mountLogin).not.toHaveBeenCalled();
    expect(mountInvite).toHaveBeenCalledTimes(1);
    expect(mountInvite).toHaveBeenCalledWith(null);
    expect(storage.removeItem).toHaveBeenCalledWith(PENDING_KEY);
    expect(stored.has(PENDING_KEY)).toBe(false);
    expect(storage.getItem).not.toHaveBeenCalled();
  },
);

it('keeps login usable if browser storage cannot be read during a callback', async () => {
  window.location.hash = '#state=oauth-state&code=oauth-code';
  storage.getItem.mockImplementation(() => {
    throw new Error('Storage unavailable');
  });

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).toHaveBeenCalledTimes(1);
  expect(mountInvite).not.toHaveBeenCalled();
});

it('keeps an invalid explicit invitation routed to its own error when clearing storage fails', async () => {
  window.location.search = '?game=preview';
  stored.set(PENDING_KEY, INVITATION_URI);
  storage.removeItem.mockImplementation(() => {
    throw new Error('Storage unavailable');
  });

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).not.toHaveBeenCalled();
  expect(mountInvite).toHaveBeenCalledTimes(1);
  expect(mountInvite).toHaveBeenCalledWith(null);
  expect(storage.getItem).not.toHaveBeenCalled();
});

it('stores a new pending URI and clears it when leaving the invitation', () => {
  stored.set(PENDING_KEY, 'older invitation');

  expect(savePendingInvite(INVITATION_URI)).toBe(true);
  expect(readPendingInvite()).toBe(INVITATION_URI);
  expect(clearPendingInvite()).toBe(true);
  expect(readPendingInvite()).toBeNull();
});

it('reports unavailable storage to the sign-in and exit callers', () => {
  storage.setItem.mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  storage.removeItem.mockImplementation(() => {
    throw new Error('Storage unavailable');
  });

  expect(savePendingInvite(INVITATION_URI)).toBe(false);
  expect(clearPendingInvite()).toBe(false);
});

it('keeps the invitation and its way back visible if the view cannot load', async () => {
  window.location.search = '?game=preview';
  vi.doMock('../invite.js', () => {
    throw new Error('Invitation module could not load');
  });

  await import('../main.js');
  await vi.dynamicImportSettled();

  expect(mountLogin).not.toHaveBeenCalled();
  expect(mountInvite).not.toHaveBeenCalled();
  expect(elements['login-view'].hidden).toBe(true);
  expect(elements['invite-view'].hidden).toBe(false);
  expect(elements['invite-loading'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-error'].textContent).toContain('Reload this page');
});
