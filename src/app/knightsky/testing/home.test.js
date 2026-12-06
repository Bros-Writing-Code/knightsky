import { beforeEach, expect, it, vi } from 'vitest';
import { getProfile, initAuth, onSessionDeleted, signOut } from '../../../atproto/auth.js';
import { mountHome } from '../home.js';
import { mountLeaderboard } from '../leaderboard.js';

vi.mock('../../../atproto/auth.js', () => ({
  getProfile: vi.fn(),
  initAuth: vi.fn(),
  onSessionDeleted: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../leaderboard.js', () => ({ mountLeaderboard: vi.fn() }));

let elements;
let replace;
beforeEach(() => {
  vi.resetAllMocks();
  replace = vi.fn();
  elements = {};
  for (const id of [
    'checking',
    'signed-in',
    'account',
    'logout',
    'signout-error',
    'home-error',
    'leaderboard',
  ]) {
    elements[id] = {
      hidden: false,
      textContent: '',
      disabled: false,
      addEventListener(type, fn) {
        this[type] = fn;
      },
    };
  }
  vi.stubGlobal('document', { getElementById: (id) => elements[id] });
  vi.stubGlobal('window', { location: { replace } });
});

it('restores the session and displays the profile', async () => {
  initAuth.mockResolvedValue({ sub: 'did:example:alice' });
  getProfile.mockResolvedValue({ handle: 'alice.test', displayName: 'Alice' });
  await mountHome();
  expect(elements['signed-in'].hidden).toBe(false);
  expect(elements.account.textContent).toBe('Alice (@alice.test)');
});

it('shows the friend leaderboard for the signed-in player', async () => {
  initAuth.mockResolvedValue({ sub: 'did:example:alice' });
  getProfile.mockResolvedValue({ handle: 'alice.test' });
  await mountHome();
  expect(elements.leaderboard.hidden).toBe(false);
  expect(mountLeaderboard).toHaveBeenCalledWith('did:example:alice');
});

it('does not load the leaderboard for signed-out visitors', async () => {
  await mountHome();
  expect(mountLeaderboard).not.toHaveBeenCalled();
});

it('sends signed-out visitors back to login', async () => {
  await mountHome();
  expect(replace).toHaveBeenCalledWith('/');
});

it('returns to login when signing out or when the session is deleted', async () => {
  initAuth.mockResolvedValue({ sub: 'did:example:alice' });
  getProfile.mockRejectedValue(new Error('offline'));
  await mountHome();
  expect(elements.account.textContent).toBe('did:example:alice');
  await elements.logout.click();
  expect(signOut).toHaveBeenCalled();
  expect(replace).toHaveBeenCalledWith('/');
  replace.mockClear();
  onSessionDeleted.mock.calls[0][0]('did:example:alice');
  expect(replace).toHaveBeenCalledWith('/');
});
