import { Chessground } from '@lichess-org/chessground';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getProfile, initAuth, signIn } from '../../../atproto/auth.js';
import { codedError, createPdsReader } from '../../../atproto/pds.js';
import { mountInvite } from '../invite.js';

vi.mock('@lichess-org/chessground', () => ({ Chessground: vi.fn() }));
vi.mock('../../../atproto/auth.js', () => ({
  getProfile: vi.fn(),
  initAuth: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock('../../../atproto/pds.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createPdsReader: vi.fn(),
}));

const ALICE = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
const BOB = 'did:plc:z72i7hdynmk6r22z27h6tvur';
const GAME_URI = `at://${ALICE}/app.knightsky.game/3m2aaaaaaaa22`;
const CID = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const LINK = `http://127.0.0.1:5173/?game=${encodeURIComponent(GAME_URI)}`;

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

function element() {
  const attributes = new Map();
  return {
    hidden: false,
    disabled: false,
    textContent: '',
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
  ]) {
    elements[id].hidden = true;
  }
  elements['invite-accept'].disabled = true;
  vi.stubGlobal('document', {
    title: 'Knightsky — Sign in',
    getElementById: (id) => elements[id],
  });
  const location = { href: LINK };
  vi.stubGlobal('window', { location });
  vi.stubGlobal('location', location);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Unexpected live network request in an invitation test');
    }),
  );
  getRecord = vi.fn().mockResolvedValue(record());
  createPdsReader.mockReturnValue({ getRecord });
  getProfile.mockResolvedValue({ handle: 'alice.bsky.social', displayName: 'Alice' });
  Chessground.mockReturnValue({ set: vi.fn(), destroy: vi.fn() });
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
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
  expect(elements['invite-error'].textContent).toContain('could not be found');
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

it('renders remote profile strings as literal text', async () => {
  const displayName = '<img src=x onerror=alert(1)>';
  const handle = 'alice<script>.bsky.social';
  getProfile.mockResolvedValue({ displayName, handle });

  await mountInvite();

  expect(elements['inviter-name'].textContent).toBe(displayName);
  expect(elements['inviter-handle'].textContent).toBe(`@${handle}`);
  expect(elements['invite-content'].hidden).toBe(false);
});

it('loads public information without starting auth or displaying an invented accepting account', async () => {
  await mountInvite();

  expect(initAuth).not.toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
  expect(elements['invite-account'].hidden).toBe(true);
  expect(elements['invite-account-handle'].textContent).toBe('');
  expect(elements['invite-accept'].disabled).toBe(true);
  expect(elements['invite-signin-form'].hidden).toBe(true);
});
