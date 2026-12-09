import { Chessground } from '@lichess-org/chessground';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getProfile, initAuth, onSessionDeleted, signIn, signOut } from '../../../atproto/auth.js';
import { codedError, createPdsReader } from '../../../atproto/pds.js';
import { createRecordWriter } from '../../../atproto/records.js';
import { mountInvite } from '../invite.js';

vi.mock('@lichess-org/chessground', () => ({ Chessground: vi.fn() }));
vi.mock('../../../atproto/auth.js', () => ({
  getProfile: vi.fn(),
  initAuth: vi.fn(),
  onSessionDeleted: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../../../atproto/pds.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createPdsReader: vi.fn(),
}));
vi.mock('../../../atproto/records.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createRecordWriter: vi.fn(),
}));

const ALICE = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
const BOB = 'did:plc:z72i7hdynmk6r22z27h6tvur';
const GAME_URI = `at://${ALICE}/app.knightsky.game/3m2aaaaaaaa22`;
const ACCEPTANCE_URI = `at://${BOB}/app.knightsky.game/3m2aaaaaaa222`;
const CID = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const LINK = `http://127.0.0.1:5173/?game=${encodeURIComponent(GAME_URI)}`;
const PLAY_URL = `./play.html?game=${encodeURIComponent(GAME_URI)}`;
const PENDING_KEY = 'knightsky.pendingInvite';
const BOB_SESSION = { sub: BOB };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function record(changes = {}) {
  return {
    uri: GAME_URI,
    cid: CID,
    value: {
      $type: 'app.knightsky.game',
      opponent: BOB,
      color: 'white',
      pgn: '',
      fen: START_FEN,
      status: 'active',
      ...changes,
    },
  };
}

function acceptance(changes = {}) {
  return {
    uri: ACCEPTANCE_URI,
    cid: CID,
    value: {
      ...record().value,
      opponent: ALICE,
      color: 'black',
      challenge: { uri: GAME_URI, cid: CID },
      ...changes,
    },
  };
}

function element() {
  const attributes = new Map();
  return {
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    focus: vi.fn(),
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    addEventListener(type, handler) {
      this[type] = handler;
    },
    set innerHTML(_value) {
      throw new Error('Invitation text must be assigned through textContent');
    },
  };
}

let elements;
let getRecord;
let stored;
let storage;
let history;
let acceptInvite;
let expectedAcceptanceCalls;

function submit(handle) {
  elements['invite-handle'].value = handle;
  return elements['invite-signin-form'].submit({ preventDefault: vi.fn() });
}

function deleteSession(did) {
  onSessionDeleted.mock.calls[0][0](did);
}

beforeEach(() => {
  vi.resetAllMocks();
  elements = Object.fromEntries(
    [
      'login-view',
      'invite-view',
      'invite-loading',
      'invite-error-panel',
      'invite-error',
      'invite-retry',
      'invite-content',
      'invite-profile-warning',
      'inviter-name',
      'inviter-handle',
      'invite-avatar',
      'invite-title',
      'invite-color',
      'invite-time-control',
      'invite-board',
      'invite-board-caption',
      'invite-account',
      'invite-account-handle',
      'invite-accept',
      'invite-signin-form',
      'invite-signed-in',
      'invite-handle',
      'invite-signin',
      'invite-switch-account',
      'invite-auth-status',
      'invite-auth-error',
      'invite-account-warning',
      'invite-decline',
      'invite-play',
      'invite-back',
    ].map((id) => [id, element()]),
  );
  for (const id of [
    'invite-view',
    'invite-loading',
    'invite-error-panel',
    'invite-retry',
    'invite-content',
    'invite-profile-warning',
    'invite-account',
    'invite-signin-form',
    'invite-play',
  ]) {
    elements[id].hidden = true;
  }
  elements['invite-accept'].disabled = true;
  vi.stubGlobal('document', {
    title: 'Knightsky — Sign in',
    getElementById: (id) => elements[id],
  });
  let url = new URL(LINK);
  const location = {
    get href() {
      return url.href;
    },
    set href(value) {
      url = new URL(value, url);
    },
    get hash() {
      return url.hash;
    },
    set hash(value) {
      url.hash = value;
    },
    get search() {
      return url.search;
    },
    get pathname() {
      return url.pathname;
    },
    get origin() {
      return url.origin;
    },
    replace: vi.fn(),
  };
  stored = new Map();
  storage = {
    getItem: vi.fn((key) => stored.get(key) ?? null),
    setItem: vi.fn((key, value) => stored.set(key, String(value))),
    removeItem: vi.fn((key) => stored.delete(key)),
  };
  history = {
    replaceState: vi.fn((_state, _title, href) => {
      location.href = href;
    }),
  };
  vi.stubGlobal('window', { location, history, sessionStorage: storage });
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Unexpected live network request in an invitation test');
    }),
  );
  getRecord = vi.fn().mockResolvedValue(record());
  acceptInvite = vi.fn().mockResolvedValue(acceptance());
  expectedAcceptanceCalls = 0;
  createPdsReader.mockReturnValue({ getRecord });
  createRecordWriter.mockReturnValue({ acceptInvite });
  getProfile.mockImplementation(async (did) =>
    did === BOB
      ? { handle: 'bob.bsky.social', displayName: 'Bob' }
      : { handle: 'alice.bsky.social', displayName: 'Alice' },
  );
  Chessground.mockReturnValue({ set: vi.fn(), destroy: vi.fn() });
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(acceptInvite).toHaveBeenCalledTimes(expectedAcceptanceCalls);
  if (!expectedAcceptanceCalls) {
    expect(createRecordWriter).not.toHaveBeenCalled();
  }
  vi.unstubAllGlobals();
});

it('shows loading without sample content until the public record arrives', async () => {
  let finishRecord;
  getRecord.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRecord = resolve;
    }),
  );

  const mounting = mountInvite();

  expect(elements['login-view'].hidden).toBe(true);
  expect(elements['invite-view'].hidden).toBe(false);
  expect(elements['invite-loading'].hidden).toBe(false);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(Chessground).not.toHaveBeenCalled();

  finishRecord(record());
  await mounting;

  expect(getRecord).toHaveBeenCalledWith(GAME_URI);
  expect(getProfile).toHaveBeenCalledWith(ALICE);
  expect(elements['invite-loading'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(elements['inviter-name'].textContent).toBe('Alice');
  expect(elements['inviter-handle'].textContent).toBe('@alice.bsky.social');
});

it('waits for the profile before showing the invitation or constructing the board', async () => {
  let finishProfile;
  getProfile.mockReturnValueOnce(
    new Promise((resolve) => {
      finishProfile = resolve;
    }),
  );

  const mounting = mountInvite();
  await vi.waitFor(() => expect(getProfile).toHaveBeenCalledWith(ALICE));

  expect(elements['invite-loading'].hidden).toBe(false);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(Chessground).not.toHaveBeenCalled();

  finishProfile({ handle: 'alice.bsky.social', displayName: 'Alice' });
  await mounting;

  expect(elements['invite-content'].hidden).toBe(false);
  expect(Chessground).toHaveBeenCalledTimes(1);
});

it.each([
  ['white', 'Black', 'black'],
  ['black', 'White', 'white'],
])('shows the opposite of the inviter’s %s color', async (color, label, orientation) => {
  getRecord.mockResolvedValue(record({ color }));
  Chessground.mockImplementation(() => {
    expect(elements['invite-content'].hidden).toBe(false);
    return { set: vi.fn(), destroy: vi.fn() };
  });

  await mountInvite();

  expect(elements['invite-content'].hidden).toBe(false);
  expect(elements['invite-error-panel'].hidden).toBe(true);
  expect(elements['invite-color'].textContent).toBe(label);
  expect(elements['invite-board'].getAttribute('aria-label')).toContain(label);
  expect(Chessground).toHaveBeenCalledWith(
    elements['invite-board'],
    expect.objectContaining({
      orientation,
      viewOnly: true,
      coordinates: false,
      drawable: { enabled: false, visible: false },
    }),
  );
});

it.each([
  [undefined, 'No time limit'],
  [{ initialMs: 300000, incrementMs: 3000, remainingMs: 300000 }, '5 min + 3 sec per move'],
  [{ initialMs: 600000, incrementMs: 0, remainingMs: 600000 }, '10 min, no increment'],
  [{ initialMs: 90000, incrementMs: 500, remainingMs: 90000 }, '1 min 30 sec + 0.5 sec per move'],
])('displays the invitation’s clock terms (%#)', async (clock, expected) => {
  getRecord.mockResolvedValue(record(clock ? { clock } : {}));

  await mountInvite();

  expect(elements['invite-time-control'].textContent).toBe(expected);
  expect(elements['invite-content'].hidden).toBe(false);
});

it.each([
  'http://127.0.0.1:5173/',
  'http://127.0.0.1:5173/?game',
  'http://127.0.0.1:5173/?game=',
  'http://127.0.0.1:5173/?game=preview',
  `http://127.0.0.1:5173/?game=${encodeURIComponent(`at://${ALICE}/app.bsky.feed.post/3m2aaaaaaaa22`)}`,
])('rejects an invalid invitation link before any public reads: %s', async (href) => {
  window.location.href = href;

  await mountInvite();

  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-error'].textContent).toMatch(/invalid/i);
  expect(elements['invite-loading'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(elements['invite-retry'].hidden).toBe(true);
  expect(getRecord).not.toHaveBeenCalled();
  expect(getProfile).not.toHaveBeenCalled();
  expect(Chessground).not.toHaveBeenCalled();
});

it.each([
  { color: 'purple' },
  { opponent: 'not-a-did' },
  { fen: undefined },
  { clock: { initialMs: 300000, incrementMs: 3000 } },
  { challenge: { uri: GAME_URI, cid: CID } },
])('rejects malformed game records and acceptance records (%#)', async (changes) => {
  getRecord.mockResolvedValue(record(changes));

  await mountInvite();

  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-error'].textContent).toContain('usable invitation');
  expect(elements['invite-content'].hidden).toBe(true);
  expect(getProfile).not.toHaveBeenCalled();
  expect(Chessground).not.toHaveBeenCalled();
});

it('reports a missing invitation without offering a network retry', async () => {
  getRecord.mockRejectedValue(codedError('RecordNotFound', 'The record was deleted'));

  await mountInvite();

  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-error'].textContent).toBe('This invitation no longer exists.');
  expect(elements['invite-retry'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(getProfile).not.toHaveBeenCalled();
  expect(Chessground).not.toHaveBeenCalled();
});

it.each(['NetworkError', 'HttpError', 'PdsResolutionFailed'])(
  'offers retry after a %s without displaying invitation details',
  async (code) => {
    getRecord.mockRejectedValue(codedError(code, 'Public read failed'));

    await mountInvite();

    expect(elements['invite-error-panel'].hidden).toBe(false);
    expect(elements['invite-retry'].hidden).toBe(false);
    expect(elements['invite-retry'].disabled).toBe(false);
    expect(elements['invite-loading'].hidden).toBe(true);
    expect(elements['invite-content'].hidden).toBe(true);
    expect(getProfile).not.toHaveBeenCalled();
    expect(Chessground).not.toHaveBeenCalled();
  },
);

it('retries the same invitation and prevents another retry while the read is pending', async () => {
  let finishRecord;
  getRecord.mockRejectedValueOnce(codedError('NetworkError', 'Offline')).mockReturnValueOnce(
    new Promise((resolve) => {
      finishRecord = resolve;
    }),
  );
  await mountInvite();

  const retrying = elements['invite-retry'].click();

  expect(elements['invite-retry'].disabled).toBe(true);
  expect(elements['invite-retry'].hidden).toBe(true);
  expect(elements['invite-loading'].hidden).toBe(false);
  expect(elements['invite-content'].hidden).toBe(true);

  finishRecord(record());
  await retrying;

  expect(getRecord).toHaveBeenCalledTimes(2);
  expect(getRecord).toHaveBeenNthCalledWith(1, GAME_URI);
  expect(getRecord).toHaveBeenNthCalledWith(2, GAME_URI);
  expect(elements['invite-error-panel'].hidden).toBe(true);
  expect(elements['invite-loading'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(Chessground).toHaveBeenCalledTimes(1);
});

it('keeps the real challenger DID visible if the profile lookup fails', async () => {
  getProfile.mockRejectedValue(new Error('Profile service unavailable'));

  await mountInvite();

  expect(elements['inviter-name'].textContent).toBe('Inviting player');
  expect(elements['inviter-handle'].textContent).toBe(ALICE);
  expect(elements['invite-title'].textContent).toBe('You’ve been invited to a game');
  expect(elements['invite-profile-warning'].hidden).toBe(false);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(Chessground).toHaveBeenCalledTimes(1);
});

it.each([
  {
    pgn: '1. e4',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  },
  { status: 'ended', termination: 'resignation', result: 'loss' },
])(
  'displays valid older invitations without deciding acceptance eligibility (%#)',
  async (changes) => {
    getRecord.mockResolvedValue(record(changes));

    await mountInvite();

    expect(elements['invite-content'].hidden).toBe(false);
    expect(elements['invite-error-panel'].hidden).toBe(true);
    expect(elements['inviter-handle'].textContent).toBe('@alice.bsky.social');
  },
);

it.each([
  ['KennyTest Song', 'KennyTest Song', 'KennyTest'],
  ['Ana Ruiz', 'Ana Ruiz', 'Ana'],
  [' \tKennyTest   Song\n ', 'KennyTest   Song', 'KennyTest'],
])(
  'keeps the full profile name %j and uses its first word in the challenge heading',
  async (displayName, fullName, headingName) => {
    getProfile.mockResolvedValue({ displayName, handle: 'inviter.bsky.social' });

    await mountInvite();

    expect(elements['inviter-name'].textContent).toBe(fullName);
    expect(elements['inviter-handle'].textContent).toBe('@inviter.bsky.social');
    expect(elements['invite-title'].textContent).toBe(`${headingName} challenged you to a game`);
  },
);

it.each([undefined, '', ' \t\n '])(
  'uses the full handle when the profile has no usable display name (%#)',
  async (displayName) => {
    getProfile.mockResolvedValue({ displayName, handle: '  inviter.bsky.social  ' });

    await mountInvite();

    expect(elements['inviter-name'].textContent).toBe('inviter.bsky.social');
    expect(elements['inviter-handle'].textContent).toBe('@inviter.bsky.social');
    expect(elements['invite-title'].textContent).toBe(
      'inviter.bsky.social challenged you to a game',
    );
  },
);

it('renders remote profile strings and the shortened heading as literal text', async () => {
  const displayName = '<img src=x onerror=alert(1)>';
  const handle = 'alice<script>.bsky.social';
  getProfile.mockResolvedValue({ displayName, handle });

  await mountInvite();

  expect(elements['inviter-name'].textContent).toBe(displayName);
  expect(elements['inviter-handle'].textContent).toBe(`@${handle}`);
  expect(elements['invite-title'].textContent).toBe('<img challenged you to a game');
  expect(elements['invite-content'].hidden).toBe(false);
});

it('checks the session once and shows the signed-out form without an invented account', async () => {
  await mountInvite();

  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(signIn).not.toHaveBeenCalled();
  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-handle'].textContent).toBe('');
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-handle'].disabled).toBe(false);
  expect(elements['invite-signin'].disabled).toBe(false);
});

it('keeps sign-in blocked while the session check is pending, even after public data loads', async () => {
  const auth = deferred();
  initAuth.mockReturnValue(auth.promise);

  const mounting = mountInvite();
  await vi.waitFor(() => expect(elements['invite-content'].hidden).toBe(false));

  expect(elements['invite-auth-status'].textContent).toMatch(/checking/i);
  expect(elements['invite-signin'].disabled).toBe(true);
  await submit('bob.bsky.social');
  expect(signIn).not.toHaveBeenCalled();

  auth.resolve(undefined);
  await mounting;

  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-signin'].disabled).toBe(false);
});

it('shows the actual signed-in account and enables explicit acceptance without writing', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);

  await mountInvite();

  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(getProfile).toHaveBeenCalledWith(BOB);
  expect(elements['invite-signed-in'].hidden).toBe(false);
  expect(elements['invite-signin-form'].hidden).toBe(true);
  expect(elements['invite-account'].hidden).toBe(false);
  expect(elements['invite-account-handle'].textContent).toBe('@bob.bsky.social');
  expect(elements['invite-account-warning'].textContent).toBe('');
  expect(elements['invite-switch-account'].disabled).toBe(false);
  expect(elements['invite-accept'].disabled).toBe(false);
  expect(elements['invite-play'].hidden).toBe(true);
  expect(window.location.replace).not.toHaveBeenCalled();
});

it('uses the signed-in DID when that account’s public profile is unavailable', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  getProfile.mockImplementation(async (did) => {
    if (did === BOB) {
      throw new Error('Profile service unavailable');
    }
    return { handle: 'alice.bsky.social', displayName: 'Alice' };
  });

  await mountInvite();

  expect(elements['invite-account-handle'].textContent).toBe(BOB);
  expect(elements['invite-account'].hidden).toBe(false);
  expect(elements['invite-signin-form'].hidden).toBe(true);
  expect(elements['invite-accept'].disabled).toBe(false);
});

it('validates an empty handle without starting OAuth or storing an invitation', async () => {
  await mountInvite();

  await submit(' @ ');

  expect(elements['invite-auth-error'].textContent).toMatch(/handle/i);
  expect(elements['invite-handle'].focus).toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('stores only the validated URI before OAuth and prevents duplicate sign-in submissions', async () => {
  const redirect = deferred();
  signIn.mockImplementation((handle) => {
    expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
    expect(handle).toBe('bob.bsky.social');
    return redirect.promise;
  });
  await mountInvite();

  const connecting = submit(' @bob.bsky.social ');

  expect(signIn).toHaveBeenCalledTimes(1);
  expect(elements['invite-signin'].disabled).toBe(true);
  expect(elements['invite-handle'].disabled).toBe(true);
  expect(elements['invite-signin'].textContent).toMatch(/connecting/i);
  await submit('bob.bsky.social');
  expect(signIn).toHaveBeenCalledTimes(1);
  expect([...stored.entries()]).toEqual([[PENDING_KEY, GAME_URI]]);

  redirect.reject(new Error('Redirect cancelled'));
  await connecting;

  expect(elements['invite-signin'].disabled).toBe(false);
  expect(elements['invite-handle'].disabled).toBe(false);
  expect(elements['invite-auth-error'].textContent).toMatch(/try again/i);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);

  signIn.mockRejectedValueOnce(new Error('Still offline'));
  await submit('bob.bsky.social');
  expect(signIn).toHaveBeenCalledTimes(2);
  expect(initAuth).toHaveBeenCalledTimes(1);
});

it('stays on the invitation and reports a storage failure before starting OAuth', async () => {
  storage.setItem.mockImplementation(() => {
    throw new Error('Storage is blocked');
  });
  await mountInvite();

  await submit('bob.bsky.social');

  expect(signIn).not.toHaveBeenCalled();
  expect(elements['invite-auth-error'].textContent).toMatch(/sav|storage/i);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(elements['invite-signin'].disabled).toBe(false);
  expect(elements['invite-handle'].disabled).toBe(false);
});

it('reports a different signed-in account and switches without losing the invitation', async () => {
  const otherSession = { sub: ALICE };
  initAuth.mockResolvedValue(otherSession);
  signOut.mockImplementation(async () => deleteSession(ALICE));
  await mountInvite();

  expect(elements['invite-account-warning'].textContent).toMatch(/different account/i);
  expect(elements['invite-accept'].disabled).toBe(true);

  await elements['invite-switch-account'].click();

  expect(signOut).toHaveBeenCalledWith(otherSession);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-warning'].textContent).toBe('');
  expect(window.location.replace).not.toHaveBeenCalled();
});

it('prevents duplicate switches while sign-out is pending', async () => {
  const signingOut = deferred();
  initAuth.mockResolvedValue(BOB_SESSION);
  signOut.mockReturnValue(signingOut.promise);
  await mountInvite();

  const switching = elements['invite-switch-account'].click();

  expect(elements['invite-switch-account'].disabled).toBe(true);
  await elements['invite-switch-account'].click();
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);

  signingOut.resolve(undefined);
  await switching;

  expect(elements['invite-signin-form'].hidden).toBe(false);
});

it('does not sign out if the invitation cannot be preserved for account switching', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  storage.setItem.mockImplementation(() => {
    throw new Error('Storage is blocked');
  });
  await mountInvite();

  await elements['invite-switch-account'].click();

  expect(signOut).not.toHaveBeenCalled();
  expect(elements['invite-account'].hidden).toBe(false);
  expect(elements['invite-auth-error'].textContent).toMatch(/sav|storage/i);
  expect(elements['invite-switch-account'].disabled).toBe(false);
});

it('shows a switch retry when sign-out fails before deleting the local session', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  signOut.mockRejectedValue(new Error('Session could not be deleted'));
  await mountInvite();

  await elements['invite-switch-account'].click();

  expect(elements['invite-account'].hidden).toBe(false);
  expect(elements['invite-signin-form'].hidden).toBe(true);
  expect(elements['invite-switch-account'].disabled).toBe(false);
  expect(elements['invite-auth-error'].textContent).not.toBe('');
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
});

it('honors local session deletion even when remote sign-out fails', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  signOut.mockImplementation(async () => {
    deleteSession(BOB);
    throw new Error('Remote revocation could not be confirmed');
  });
  await mountInvite();

  await elements['invite-switch-account'].click();

  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-handle'].textContent).toBe('');
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-signin'].disabled).toBe(false);
  expect(elements['invite-auth-error'].textContent).not.toBe('');
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
});

it('shows sign-in when the current session expires, ignoring unrelated session deletions', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  await mountInvite();

  deleteSession(ALICE);
  expect(elements['invite-account'].hidden).toBe(false);

  deleteSession(BOB);

  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-handle'].textContent).toBe('');
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(elements['invite-accept'].disabled).toBe(true);
});

it('does not restore a stale accepting account when its delayed profile arrives after sign-out', async () => {
  const ownProfile = deferred();
  initAuth.mockResolvedValue(BOB_SESSION);
  getProfile.mockImplementation((did) =>
    did === BOB
      ? ownProfile.promise
      : Promise.resolve({ handle: 'alice.bsky.social', displayName: 'Alice' }),
  );

  const mounting = mountInvite();
  await vi.waitFor(() => expect(getProfile).toHaveBeenCalledWith(BOB));
  deleteSession(BOB);
  ownProfile.resolve({ handle: 'bob.bsky.social', displayName: 'Bob' });
  await mounting;

  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-handle'].textContent).toBe('');
  expect(elements['invite-signin-form'].hidden).toBe(false);
});

it('keeps authentication outside invitation-data retry', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  getRecord.mockRejectedValueOnce(codedError('NetworkError', 'Offline'));
  await mountInvite();

  await elements['invite-retry'].click();

  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(getRecord).toHaveBeenCalledTimes(2);
  expect(elements['invite-account-handle'].textContent).toBe('@bob.bsky.social');
  expect(elements['invite-accept'].disabled).toBe(false);
});

it('lets the SDK consume an OAuth callback, then restores and refetches the invitation', async () => {
  window.location.href = 'http://127.0.0.1:5173/#state=test&code=authorization';
  stored.set(PENDING_KEY, GAME_URI);
  initAuth.mockImplementation(async () => {
    expect(window.location.hash).toContain('code=authorization');
    history.replaceState(null, '', '/');
    return BOB_SESSION;
  });

  await mountInvite(GAME_URI);

  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(window.location.href).toBe(LINK);
  expect(getRecord).toHaveBeenCalledWith(GAME_URI);
  expect(elements['invite-account-handle'].textContent).toBe('@bob.bsky.social');
  expect(window.location.replace).not.toHaveBeenCalled();
  expect(elements['invite-accept'].disabled).toBe(false);
});

it('retains the invitation after a denied OAuth callback and allows a fresh sign-in', async () => {
  window.location.href = 'http://127.0.0.1:5173/#state=test&error=access_denied';
  stored.set(PENDING_KEY, GAME_URI);
  initAuth.mockImplementation(async () => {
    history.replaceState(null, '', '/');
    throw new Error('Authorization denied');
  });

  await mountInvite(GAME_URI);

  expect(window.location.href).toBe(LINK);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(elements['invite-content'].hidden).toBe(false);
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-auth-error'].textContent).not.toBe('');

  signIn.mockRejectedValueOnce(new Error('Offline'));
  await submit('bob.bsky.social');
  expect(signIn).toHaveBeenCalledWith('bob.bsky.social');
  expect(initAuth).toHaveBeenCalledTimes(1);
});

it('preserves callback information if authentication fails before the SDK consumes it', async () => {
  const callbackHash = '#state=test&code=authorization';
  window.location.href = `http://127.0.0.1:5173/${callbackHash}`;
  stored.set(PENDING_KEY, GAME_URI);
  initAuth.mockRejectedValue(new Error('Client metadata unavailable'));

  await mountInvite(GAME_URI);

  expect(window.location.href).toBe(`${LINK}${callbackHash}`);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(elements['invite-signin-form'].hidden).toBe(false);
  expect(elements['invite-auth-error'].textContent).not.toBe('');
});

it('finishes OAuth even when reloading the invitation fails', async () => {
  window.location.href = 'http://127.0.0.1:5173/#state=test&code=authorization';
  stored.set(PENDING_KEY, GAME_URI);
  getRecord.mockRejectedValue(codedError('NetworkError', 'Inviter server unavailable'));
  initAuth.mockImplementation(async () => {
    history.replaceState(null, '', '/');
    return BOB_SESSION;
  });

  await mountInvite(GAME_URI);

  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(window.location.href).toBe(LINK);
  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-retry'].hidden).toBe(false);
});

it('an explicit invitation takes precedence over a saved pending URI', async () => {
  const oldUri = `at://${ALICE}/app.knightsky.game/3m2aaaaaaa222`;
  stored.set(PENDING_KEY, oldUri);

  await mountInvite(oldUri);

  expect(getRecord).toHaveBeenCalledWith(GAME_URI);
  expect(getRecord).not.toHaveBeenCalledWith(oldUri);
  expect(storage.setItem).not.toHaveBeenCalled();
});

it('an invalid explicit link discards an older pending invitation', async () => {
  window.location.href = 'http://127.0.0.1:5173/?game=preview';
  stored.set(PENDING_KEY, GAME_URI);

  await mountInvite(GAME_URI);

  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(elements['invite-error'].textContent).toMatch(/invalid/i);
  expect(getRecord).not.toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
});

it('rejects corrupt saved invitation data without reading it from a player’s server', async () => {
  window.location.href = 'http://127.0.0.1:5173/#state=test&code=authorization';
  stored.set(PENDING_KEY, 'https://untrusted.example/redirect');

  await mountInvite('https://untrusted.example/redirect');

  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(getRecord).not.toHaveBeenCalled();
  expect(elements['invite-error'].textContent).toMatch(/invalid/i);
  expect(window.location.replace).not.toHaveBeenCalled();
});

it.each(['invite-back', 'invite-decline'])(
  '%s clears pending invitation state when leaving',
  async (id) => {
    await mountInvite();
    stored.set(PENDING_KEY, GAME_URI);

    elements[id].click({ button: 0, preventDefault: vi.fn() });

    expect(stored.has(PENDING_KEY)).toBe(false);
  },
);

it('does not restore a callback invitation after the visitor has chosen to leave', async () => {
  const auth = deferred();
  window.location.href = 'http://127.0.0.1:5173/#state=test&code=authorization';
  stored.set(PENDING_KEY, GAME_URI);
  initAuth.mockReturnValue(auth.promise);
  const mounting = mountInvite(GAME_URI);

  elements['invite-back'].click({ button: 0, preventDefault: vi.fn() });
  history.replaceState.mockClear();
  auth.resolve(BOB_SESSION);
  await mounting;

  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(history.replaceState).not.toHaveBeenCalled();
});

it.each(['metaKey', 'ctrlKey'])(
  'keeps the current invitation active when Back opens another tab with %s',
  async (modifier) => {
    const auth = deferred();
    window.location.href = 'http://127.0.0.1:5173/#state=test&code=authorization';
    stored.set(PENDING_KEY, GAME_URI);
    initAuth.mockReturnValue(auth.promise);
    const mounting = mountInvite(GAME_URI);

    elements['invite-back'].click({ button: 0, [modifier]: true, preventDefault: vi.fn() });

    expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
    auth.resolve(BOB_SESSION);
    await mounting;

    expect(new URL(window.location.href).searchParams.get('game')).toBe(GAME_URI);
    expect(elements['invite-account'].hidden).toBe(false);
    expect(elements['invite-account-handle'].textContent).toBe('@bob.bsky.social');
    expect(elements['invite-content'].hidden).toBe(false);
  },
);

it.each([undefined, { sub: ALICE }])(
  'refuses acceptance without the matching recipient session (%#)',
  async (session) => {
    initAuth.mockResolvedValue(session);
    await mountInvite();

    expect(elements['invite-accept'].disabled).toBe(true);
    expect(elements['invite-play'].hidden).toBe(true);
    await elements['invite-accept'].click();

    expect(acceptInvite).not.toHaveBeenCalled();
    expect(createRecordWriter).not.toHaveBeenCalled();
  },
);

it('keeps acceptance disabled until both the invitation and session are ready', async () => {
  const publicRecord = deferred();
  initAuth.mockResolvedValue(BOB_SESSION);
  getRecord.mockReturnValue(publicRecord.promise);
  const mounting = mountInvite();
  await vi.waitFor(() => expect(getProfile).toHaveBeenCalledWith(BOB));

  expect(elements['invite-accept'].disabled).toBe(true);
  await elements['invite-accept'].click();
  expect(acceptInvite).not.toHaveBeenCalled();

  publicRecord.resolve(record());
  await mounting;

  expect(elements['invite-accept'].disabled).toBe(false);
  expect(acceptInvite).not.toHaveBeenCalled();
});

it('writes only on an explicit click, blocks duplicate actions, and opens the game', async () => {
  const invitation = record();
  const writing = deferred();
  initAuth.mockResolvedValue(BOB_SESSION);
  getRecord.mockResolvedValue(invitation);
  acceptInvite.mockReturnValue(writing.promise);
  await mountInvite();
  stored.set(PENDING_KEY, GAME_URI);

  expect(acceptInvite).not.toHaveBeenCalled();
  expect(elements['invite-accept'].textContent).toBe('Accept and play');
  expect(elements['invite-play'].hidden).toBe(true);
  expectedAcceptanceCalls = 1;
  const accepting = elements['invite-accept'].click();
  await vi.waitFor(() => expect(acceptInvite).toHaveBeenCalled()); // after the re-read (#225)

  expect(createRecordWriter).toHaveBeenCalledWith(BOB_SESSION);
  expect(acceptInvite).toHaveBeenCalledWith(invitation);
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(elements['invite-accept'].textContent).toBe('Accepting…');
  expect(elements['invite-play'].hidden).toBe(true);
  expect(elements['invite-switch-account'].disabled).toBe(true);
  expect(elements['invite-decline'].getAttribute('aria-disabled')).toBe('true');
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(window.location.replace).not.toHaveBeenCalled();

  const declineEvent = { button: 0, preventDefault: vi.fn() };
  elements['invite-decline'].click(declineEvent);
  expect(declineEvent.preventDefault).toHaveBeenCalled();
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  await elements['invite-switch-account'].click();
  expect(signOut).not.toHaveBeenCalled();
  await elements['invite-accept'].click();
  expect(acceptInvite).toHaveBeenCalledTimes(1);

  writing.resolve(acceptance());
  await accepting;

  expect(elements['invite-auth-status'].textContent).toBe(
    'Invitation accepted. Your acceptance is saved to your account.',
  );
  expect(elements['invite-auth-error'].textContent).toBe('');
  expect(elements['invite-accept'].textContent).toBe('Accepted');
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(elements['invite-decline'].hidden).toBe(true);
  expect(elements['invite-play'].hidden).toBe(false);
  expect(elements['invite-play'].getAttribute('href')).toBe(PLAY_URL);
  expect(elements['invite-switch-account'].disabled).toBe(true);
  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(window.location.href).toBe(LINK);
  // Play gets the shared invitation URI, not the URI of my own acceptance.
  expect(ACCEPTANCE_URI).not.toBe(GAME_URI);
  expect(window.location.replace.mock.calls).toEqual([[PLAY_URL]]);

  await elements['invite-accept'].click();
  await elements['invite-switch-account'].click();
  expect(acceptInvite).toHaveBeenCalledTimes(1);
  expect(signOut).not.toHaveBeenCalled();

  deleteSession(BOB);
  expect(elements['invite-play'].hidden).toBe(true);
});

it('keeps a failed acceptance retryable and uses the same invitation for a successful retry', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  acceptInvite.mockRejectedValueOnce(codedError('NetworkError', 'Connection interrupted'));
  await mountInvite();
  stored.set(PENDING_KEY, GAME_URI);
  expectedAcceptanceCalls = 2;

  await elements['invite-accept'].click();

  expect(elements['invite-auth-error'].textContent).toBe(
    'Could not confirm acceptance. Check your connection and try again.',
  );
  expect(elements['invite-accept'].disabled).toBe(false);
  expect(elements['invite-accept'].textContent).toBe('Accept and play');
  expect(elements['invite-play'].hidden).toBe(true);
  expect(elements['invite-switch-account'].disabled).toBe(false);
  expect(elements['invite-decline'].getAttribute('aria-disabled')).not.toBe('true');
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(window.location.replace).not.toHaveBeenCalled();

  await elements['invite-accept'].click();

  expect(window.location.replace.mock.calls).toEqual([[PLAY_URL]]);
  expect(acceptInvite).toHaveBeenNthCalledWith(1, record());
  expect(acceptInvite).toHaveBeenNthCalledWith(2, record());
  expect(elements['invite-auth-error'].textContent).toBe('');
  expect(elements['invite-auth-status'].textContent).toContain('Invitation accepted');
  expect(elements['invite-play'].hidden).toBe(false);
  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(initAuth).toHaveBeenCalledTimes(1);
});

it.each([
  ['RateLimited', /wait|moment|later/i],
  ['InvalidRecord', /invitation|accept/i],
  ['HttpError', /try again|accept/i],
])('shows a recoverable acceptance error for %s', async (code, message) => {
  initAuth.mockResolvedValue(BOB_SESSION);
  acceptInvite.mockRejectedValue(codedError(code, 'Acceptance unavailable'));
  await mountInvite();
  stored.set(PENDING_KEY, GAME_URI);
  expectedAcceptanceCalls = 1;

  await elements['invite-accept'].click();

  expect(elements['invite-auth-error'].textContent).toMatch(message);
  expect(elements['invite-auth-status'].textContent).not.toContain('Invitation accepted');
  expect(elements['invite-accept'].disabled).toBe(false);
  expect(elements['invite-decline'].hidden).toBe(false);
  expect(elements['invite-play'].hidden).toBe(true);
  expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
  expect(window.location.replace).not.toHaveBeenCalled();
});

it('shows a finished existing acceptance instead of treating it as a new active game', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  acceptInvite.mockResolvedValue(
    acceptance({ status: 'ended', termination: 'agreement', result: 'draw' }),
  );
  await mountInvite();
  stored.set(PENDING_KEY, GAME_URI);
  expectedAcceptanceCalls = 1;

  await elements['invite-accept'].click();

  expect(elements['invite-auth-status'].textContent).toBe(
    'This game has finished. Your saved game record is already marked as finished.',
  );
  expect(elements['invite-accept'].textContent).toBe('Game finished');
  expect(elements['invite-play'].hidden).toBe(true);
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(elements['invite-switch-account'].disabled).toBe(true);
  expect(elements['invite-decline'].hidden).toBe(true);
  expect(stored.has(PENDING_KEY)).toBe(false);
  expect(window.location.replace).not.toHaveBeenCalled();
  await elements['invite-accept'].click();
  expect(acceptInvite).toHaveBeenCalledTimes(1);
});

it.each([
  {
    pgn: '1. e4',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  },
  { status: 'ended', termination: 'resignation', result: 'loss' },
])('lets the existing writer reopen progressed or ended invitations (%#)', async (changes) => {
  const invitation = record(changes);
  initAuth.mockResolvedValue(BOB_SESSION);
  getRecord.mockResolvedValue(invitation);
  await mountInvite();

  expect(elements['invite-accept'].disabled).toBe(false);
  expectedAcceptanceCalls = 1;
  await elements['invite-accept'].click();

  expect(acceptInvite).toHaveBeenCalledWith(invitation);
  expect(elements['invite-auth-status'].textContent).toContain('Invitation accepted');
  expect(elements['invite-play'].hidden).toBe(false);
  expect(window.location.replace).toHaveBeenCalledWith(PLAY_URL);
});

it.each(['success', 'failure'])(
  'does not apply an acceptance %s after the accepting session is deleted',
  async (outcome) => {
    const writing = deferred();
    initAuth.mockResolvedValue(BOB_SESSION);
    acceptInvite.mockReturnValue(writing.promise);
    await mountInvite();
    stored.set(PENDING_KEY, GAME_URI);
    expectedAcceptanceCalls = 1;
    const accepting = elements['invite-accept'].click();
    await vi.waitFor(() => expect(acceptInvite).toHaveBeenCalled()); // after the re-read (#225)

    deleteSession(BOB);

    expect(elements['invite-signin-form'].hidden).toBe(false);
    expect(elements['invite-signin'].disabled).toBe(true);
    await submit('bob.bsky.social');
    expect(signIn).not.toHaveBeenCalled();

    if (outcome === 'success') {
      writing.resolve(acceptance());
    } else {
      writing.reject(codedError('NetworkError', 'Old account request failed'));
    }
    await accepting;

    expect(elements['invite-account'].hidden).toBe(true);
    expect(elements['invite-signin-form'].hidden).toBe(false);
    expect(elements['invite-signin'].disabled).toBe(false);
    expect(elements['invite-accept'].disabled).toBe(true);
    expect(elements['invite-play'].hidden).toBe(true);
    expect(elements['invite-auth-status'].textContent).not.toContain('Invitation accepted');
    expect(elements['invite-auth-error'].textContent).not.toContain('Could not confirm acceptance');
    expect(stored.get(PENDING_KEY)).toBe(GAME_URI);
    expect(window.location.replace).not.toHaveBeenCalled();
  },
);

it.each(['success', 'failure'])(
  'does not repaint an acceptance %s after Back leaves the invitation',
  async (outcome) => {
    const writing = deferred();
    initAuth.mockResolvedValue(BOB_SESSION);
    acceptInvite.mockReturnValue(writing.promise);
    await mountInvite();
    stored.set(PENDING_KEY, GAME_URI);
    expectedAcceptanceCalls = 1;
    const accepting = elements['invite-accept'].click();
    await vi.waitFor(() => expect(acceptInvite).toHaveBeenCalled()); // after the re-read (#225)
    const backEvent = { button: 0, preventDefault: vi.fn() };

    elements['invite-back'].click(backEvent);

    expect(backEvent.preventDefault).not.toHaveBeenCalled();
    expect(stored.has(PENDING_KEY)).toBe(false);
    const statusBeforeLeaving = elements['invite-auth-status'].textContent;
    const errorBeforeLeaving = elements['invite-auth-error'].textContent;

    if (outcome === 'success') {
      writing.resolve(acceptance());
    } else {
      writing.reject(codedError('NetworkError', 'Request finished after navigation'));
    }
    await accepting;

    expect(elements['invite-auth-status'].textContent).toBe(statusBeforeLeaving);
    expect(elements['invite-auth-error'].textContent).toBe(errorBeforeLeaving);
    expect(elements['invite-play'].hidden).toBe(true);
    expect(stored.has(PENDING_KEY)).toBe(false);
    expect(window.location.replace).not.toHaveBeenCalled();
  },
);

it.each(['while accepting', 'after success'])(
  'keeps acceptance feedback when the account profile arrives %s',
  async (profileTiming) => {
    const ownProfile = deferred();
    const writing = deferred();
    initAuth.mockResolvedValue(BOB_SESSION);
    getProfile.mockImplementation((did) =>
      did === BOB
        ? ownProfile.promise
        : Promise.resolve({ handle: 'alice.bsky.social', displayName: 'Alice' }),
    );
    acceptInvite.mockReturnValue(writing.promise);
    const mounting = mountInvite();
    await vi.waitFor(() => expect(elements['invite-accept'].disabled).toBe(false));
    expectedAcceptanceCalls = 1;
    const accepting = elements['invite-accept'].click();

    if (profileTiming === 'while accepting') {
      ownProfile.resolve({ handle: 'bob.bsky.social', displayName: 'Bob' });
      await mounting;
      expect(elements['invite-accept'].textContent).toBe('Accepting…');
      expect(elements['invite-accept'].disabled).toBe(true);
    }
    writing.resolve(acceptance());
    await accepting;
    if (profileTiming === 'after success') {
      ownProfile.resolve({ handle: 'bob.bsky.social', displayName: 'Bob' });
      await mounting;
    }

    expect(elements['invite-account-handle'].textContent).toBe('@bob.bsky.social');
    expect(elements['invite-auth-status'].textContent).toBe(
      'Invitation accepted. Your acceptance is saved to your account.',
    );
    expect(elements['invite-accept'].textContent).toBe('Accepted');
    expect(elements['invite-accept'].disabled).toBe(true);
    expect(elements['invite-play'].hidden).toBe(false);
  },
);

it('accepts nothing if the invitation was cancelled after the page loaded (#225)', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  await mountInvite();
  getRecord.mockRejectedValue(codedError('RecordNotFound', 'The record was deleted'));

  await elements['invite-accept'].click();

  expect(elements['invite-error-panel'].hidden).toBe(false);
  expect(elements['invite-error'].textContent).toBe('This invitation no longer exists.');
  expect(elements['invite-retry'].hidden).toBe(true);
  expect(elements['invite-content'].hidden).toBe(true);
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(window.location.replace).not.toHaveBeenCalled();
});

it('still opens the game when the inviter’s server cannot be reached on Accept (#225)', async () => {
  initAuth.mockResolvedValue(BOB_SESSION);
  await mountInvite();
  getRecord.mockRejectedValue(codedError('NetworkError', 'Offline'));
  expectedAcceptanceCalls = 1;

  await elements['invite-accept'].click();

  expect(acceptInvite).toHaveBeenCalledWith(record());
  expect(window.location.replace).toHaveBeenCalledWith(PLAY_URL);
});

it.each([
  ['Back is clicked', () => elements['invite-back'].click({ button: 0, preventDefault: vi.fn() })],
  ['the session ends', () => deleteSession(BOB)],
])('writes nothing if %s while the invitation is read again (#225)', async (_name, leave) => {
  const reading = deferred();
  initAuth.mockResolvedValue(BOB_SESSION);
  await mountInvite();
  getRecord.mockReturnValue(reading.promise);
  const accepting = elements['invite-accept'].click();

  leave();
  reading.resolve(record());
  await accepting;

  expect(window.location.replace).not.toHaveBeenCalled();
});
