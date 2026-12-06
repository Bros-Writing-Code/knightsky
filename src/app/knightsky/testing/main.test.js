import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountLogin } from '../login.js';

vi.mock('../login.js', () => ({ mountLogin: vi.fn() }));
const { mountInvite } = vi.hoisted(() => ({ mountInvite: vi.fn() }));

let elements;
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
  vi.stubGlobal('window', { location: { search: '' } });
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
