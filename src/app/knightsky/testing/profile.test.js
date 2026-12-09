import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getProfile, initAuth, onSessionDeleted, signOut } from '../../../atproto/auth.js';
import { mountLeaderboard } from '../leaderboard.js';

vi.mock('@atproto-labs/did-resolver', () => ({
  createDidResolver: () => ({ resolve: async () => ({}) }),
  extractPdsUrl: () => new URL('https://pds.example'),
}));
vi.mock('../../../atproto/auth.js', () => ({
  getProfile: vi.fn(),
  initAuth: vi.fn(),
  onSessionDeleted: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../../../atproto/pds.js', () => ({
  GAME: 'app.knightsky.game',
  callXrpc: async () => ({ collections: [] }),
  createPdsReader: () => ({ async *listRecords() {} }),
}));
vi.mock('../leaderboard.js', () => ({ mountLeaderboard: vi.fn() }));

const ALICE = 'did:example:alice';
const SESSION = { sub: ALICE, fetchHandler() {} };

function element() {
  return {
    hidden: false,
    disabled: false,
    textContent: '',
    append: vi.fn(),
    replaceChildren: vi.fn(),
  };
}

let elements;
let replace;
let windowEvents;

/** profile.js mounts itself on import, so each test imports a fresh copy. */
async function openProfile() {
  await import('../profile.js');
}

/** Opens Profile signed in and waits until the games have loaded. */
async function openSignedIn() {
  initAuth.mockResolvedValue(SESSION);
  await openProfile();
  await vi.waitFor(() =>
    expect(elements.notice.textContent).toBe('No completed online games yet.'),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  getProfile.mockResolvedValue({ handle: 'alice.test', displayName: 'Alice' });
  replace = vi.fn();
  windowEvents = {};
  elements = Object.fromEntries(
    [
      'status',
      'profile-body',
      'banner',
      'avatar',
      'nav-avatar',
      'name',
      'handle',
      'did',
      'bio',
      'edit-profile',
      'total',
      'wins',
      'draws',
      'losses',
      'refresh',
      'games',
      'pds',
      'collections',
      'download',
      'logout',
      'notice',
    ].map((id) => [id, element()]),
  );
  elements['profile-body'].hidden = true;
  vi.stubGlobal('document', {
    hidden: false,
    getElementById: (id) => elements[id],
    createElement: element,
    addEventListener: vi.fn(),
  });
  vi.stubGlobal('window', {
    addEventListener: (type, handler) => {
      windowEvents[type] = handler;
    },
  });
  vi.stubGlobal('location', { replace });
  // The page refreshes every minute; a real timer would outlive the test.
  vi.stubGlobal('setInterval', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('sends signed-out visitors to sign in without loading the leaderboard', async () => {
  await openProfile();
  await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  expect(elements['profile-body'].hidden).toBe(true);
  expect(mountLeaderboard).not.toHaveBeenCalled();
});

it('offers a sign-in link instead of redirecting when the session cannot be restored', async () => {
  initAuth.mockRejectedValue(new Error('offline'));
  await openProfile();
  await vi.waitFor(() => expect(elements.status.append).toHaveBeenCalled());
  expect(elements.status.append.mock.calls[0][0].href).toBe('/');
  expect(replace).not.toHaveBeenCalled();
  expect(mountLeaderboard).not.toHaveBeenCalled();
});

it('shows the account and loads the friend leaderboard once, not on every refresh', async () => {
  await openSignedIn();
  expect(elements['profile-body'].hidden).toBe(false);
  expect(elements.name.textContent).toBe('Alice');
  await windowEvents.focus();
  expect(mountLeaderboard.mock.calls).toEqual([[ALICE]]);
});

it('uses the handle for the top-right logo and the display name for the large avatar', async () => {
  getProfile.mockResolvedValue({ handle: 'ali.test', displayName: 'Mohammadi' });
  await openSignedIn();
  await vi.waitFor(() => expect(elements['nav-avatar'].textContent).toBe('A'));
  expect(elements.avatar.textContent).toBe('M');
});

it('returns to sign in after signing out', async () => {
  await openSignedIn();
  await elements.logout.onclick();
  expect(signOut).toHaveBeenCalledWith(SESSION);
  expect(replace).toHaveBeenCalledWith('/');
});

it('stays on the page when sign out fails', async () => {
  signOut.mockRejectedValue(new Error('offline'));
  await openSignedIn();
  await elements.logout.onclick();
  expect(replace).not.toHaveBeenCalled();
  expect(elements.notice.textContent).toContain('Please try again');
  expect(elements.logout.disabled).toBe(false);
});

it('returns to sign in when this session is deleted, ignoring other sessions', async () => {
  await openSignedIn();
  const deleteSession = onSessionDeleted.mock.calls[0][0];
  deleteSession('did:example:bob');
  expect(replace).not.toHaveBeenCalled();
  deleteSession(ALICE);
  expect(replace).toHaveBeenCalledWith('/');
});

it('links Edit profile to the account on bsky.app by handle, not an encoded DID (#259)', async () => {
  await openSignedIn();
  await vi.waitFor(() =>
    expect(elements['edit-profile'].href).toBe('https://bsky.app/profile/alice.test'),
  );
});

it('falls back to the plain DID when the profile cannot be loaded (#259)', async () => {
  getProfile.mockRejectedValue(new Error('offline'));
  await openSignedIn();
  await vi.waitFor(() => expect(elements.bio.textContent).toBe('Bluesky profile unavailable.'));
  expect(elements['edit-profile'].href).toBe(`https://bsky.app/profile/${ALICE}`);
  expect(elements['edit-profile'].href).not.toContain('%3A');
});
