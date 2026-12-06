// @ts-check
// Connects the challenge modal to the player's account: restores the session, starts the online
// games store (as the Play page does), and looks players up on Bluesky.
import { getProfile, initAuth } from '../../atproto/auth.js';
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
 * @returns {Promise<ChallengeServices>}
 */
export async function connectChallenges(loginHref) {
  const session = await initAuth().catch((error) => {
    console.error('Could not restore the session', error);
    return undefined;
  });
  if (!session) {
    return {
      signedIn: false,
      loginHref,
      recentOpponents: async () => [],
      findPlayer: async () => null,
      sendInvite: async () => ({ ok: false, error: 'Sign in to send a challenge.' }),
    };
  }
  // Loaded on sign-in only, so the Jetstream and lexicon code stays out of the first load.
  const [{ createOnlineGames }, { createRecordWriter }] = await Promise.all([
    import('../online/onlineGames.js'),
    import('../../atproto/records.js'),
  ]);
  const online = createOnlineGames({
    myDid: session.sub,
    writer: createRecordWriter(session),
    onChange: () => {}, // My games still shows sample games; the list is not wired up yet.
    onError: (gameId, error) => console.warn('Online games:', gameId, error),
  });
  return {
    signedIn: true,
    loginHref,
    async recentOpponents() {
      const players = await Promise.all(recentOpponentDids(online.list(), session.sub).map(lookUp));
      return players.filter((player) => player !== null);
    },
    findPlayer: lookUp,
    sendInvite: online.sendInvite,
  };
}
