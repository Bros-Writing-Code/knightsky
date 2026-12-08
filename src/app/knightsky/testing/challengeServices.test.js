import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initAuth, onSessionDeleted } from '../../../atproto/auth.js';
import { createOnlineGames } from '../../online/onlineGames.js';
import { connectChallenges } from '../challengeServices.js';

vi.mock('../../../atproto/auth.js', () => ({
  getProfile: vi.fn(),
  initAuth: vi.fn(),
  onSessionDeleted: vi.fn(),
}));
vi.mock('../../../atproto/records.js', () => ({ createRecordWriter: vi.fn() }));
vi.mock('../../online/onlineGames.js', () => ({ createOnlineGames: vi.fn() }));

const ALICE = 'did:example:alice';
const BOB = 'did:example:bob';

let onSignedIn;
let onSignedOut;
beforeEach(() => {
  vi.resetAllMocks();
  onSignedIn = vi.fn();
  onSignedOut = vi.fn();
  createOnlineGames.mockReturnValue({
    list: () => [],
    sendInvite: vi.fn(),
    clock: vi.fn(),
    stop: vi.fn(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function deleteSession(did) {
  onSessionDeleted.mock.calls[0][0](did);
}

it('reports a visitor who is not signed in', async () => {
  const services = await connectChallenges('../', { onSignedIn, onSignedOut });
  expect(onSignedOut).toHaveBeenCalledTimes(1);
  expect(onSignedIn).not.toHaveBeenCalled();
  expect(services.signedIn).toBe(false);
  expect(createOnlineGames).not.toHaveBeenCalled();
});

it('works without an onSignedOut callback', async () => {
  const services = await connectChallenges('../');
  expect(services).toMatchObject({ signedIn: false, loginHref: '../' });
});

it('reports only the deletion of the session it restored', async () => {
  initAuth.mockResolvedValue({ sub: ALICE });
  const services = await connectChallenges('../', { onSignedIn, onSignedOut });
  expect(services.signedIn).toBe(true);
  expect(initAuth).toHaveBeenCalledTimes(1);
  expect(onSignedIn.mock.calls).toEqual([[ALICE]]);

  deleteSession(BOB);
  expect(onSignedOut).not.toHaveBeenCalled();

  deleteSession(ALICE);
  expect(onSignedOut).toHaveBeenCalledTimes(1);
});

it('stays on the page when restoring fails, even if initAuth deleted the session first', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  initAuth.mockImplementation(async () => {
    deleteSession(ALICE);
    throw new Error('ScopeNotGranted');
  });
  const services = await connectChallenges('../', { onSignedIn, onSignedOut });
  expect(onSignedIn).not.toHaveBeenCalled();
  expect(onSignedOut).not.toHaveBeenCalled();
  expect(services).toMatchObject({ signedIn: false, loginHref: '../' });
  expect(logged).toHaveBeenCalled();
});

it('exposes the shared game list and clock and forwards updates', async () => {
  initAuth.mockResolvedValue({ sub: ALICE });
  const onChange = vi.fn();
  const services = await connectChallenges('../', { onChange });
  const store = createOnlineGames.mock.results[0].value;
  expect(services.listGames).toBe(store.list);
  expect(services.clock).toBe(store.clock);
  expect(services.stop).toBe(store.stop);
  createOnlineGames.mock.calls[0][0].onChange();
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('forwards reconnection notifications to the page', async () => {
  initAuth.mockResolvedValue({ sub: ALICE });
  const onReconnect = vi.fn();
  await connectChallenges('../', { onReconnect });
  createOnlineGames.mock.calls[0][0].onReconnect();
  expect(onReconnect).toHaveBeenCalledTimes(1);
});
