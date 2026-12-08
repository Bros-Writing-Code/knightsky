// @ts-check
// Connects the challenge modal to the player's account: restores the session, starts the online
// games store (as the Play page does), and looks players up on Bluesky.
import { getProfile, initAuth, onSessionDeleted } from '../../atproto/auth.js';
import { recentOpponentDids } from './challengeModel.js';

/** @typedef {import('./challengeModal.js').ChallengeServices} ChallengeServices */

/**
 * Looks up a player by DID or handle; null if there is no such player or the lookup fails.
 * @param {string} actor
 * @returns {Promise<import('./challengeModel.js').Player | null>}
 */
async function lookUp(actor) {
  try {
    const { did, handle, displayName } = await getProfile(actor);
    return { did, handle, name: displayName?.trim() || `@${handle}` };
  } catch {
    return null;
  }
}

/**
 * Restores the session and returns what the challenge modal needs. Signed out (or if the session
 * can't be restored), the modal shows a sign-in link instead of the form.
 *
 * @param {string} loginHref where the sign-in link goes
 * @param {{ onSignedIn?: (did: string) => void, onSignedOut?: () => void, onChange?: () => void, onError?: (message: string) => void, onReconnect?: () => void }} [options]
 *   `onSignedIn` runs with the player's DID once the session is restored. `onSignedOut` runs when
 *   nobody is signed in, or when this session is deleted later. Neither runs when restoring the
 *   session fails. Game updates, connection errors and reconnections are forwarded to the page.
 * @returns {Promise<ChallengeServices & { listGames: () => import('../online/onlineGames.js').OnlineGame[], clock: (id: string) => import('../../atproto/clock.js').ClockState | null, stop: () => void }>}
 */
export async function connectChallenges(
  loginHref,
  { onSignedIn, onSignedOut, onChange = () => {}, onError = () => {}, onReconnect = () => {} } = {},
) {
  /** @type {Awaited<ReturnType<typeof initAuth>>} */
  let session;
  // initAuth can delete a session itself and then throw. No session is set yet at that point, so
  // it counts as a failed restore, not a sign-out.
  onSessionDeleted((sub) => {
    if (session?.sub === sub) {
      onSignedOut?.();
    }
  });
  try {
    session = await initAuth();
    if (!session) {
      onSignedOut?.();
    }
  } catch (error) {
    console.error('Could not restore the session', error);
  }
  if (!session) {
    return {
      signedIn: false,
      listGames: () => [],
      clock: () => null,
      stop: () => {},
      loginHref,
      recentOpponents: async () => [],
      findPlayer: async () => null,
      sendInvite: async () => ({ ok: false, error: 'Sign in to send a challenge.' }),
    };
  }
  const myDid = session.sub;
  onSignedIn?.(myDid);
  // Loaded on sign-in only, so the Jetstream and lexicon code stays out of the first load.
  const [{ createOnlineGames }, { createRecordWriter }] = await Promise.all([
    import('../online/onlineGames.js'),
    import('../../atproto/records.js'),
  ]);
  const online = createOnlineGames({
    myDid,
    writer: createRecordWriter(session),
    onChange,
    onReconnect,
    onError: (gameId, error) => {
      console.warn('Online games:', gameId, error);
      onError(error.message);
    },
  });
  return {
    signedIn: true,
    listGames: online.list,
    clock: online.clock,
    stop: online.stop,
    loginHref,
    async recentOpponents() {
      const players = await Promise.all(recentOpponentDids(online.list(), myDid).map(lookUp));
      return players.filter((player) => player !== null);
    },
    findPlayer: lookUp,
    sendInvite: online.sendInvite,
  };
}
