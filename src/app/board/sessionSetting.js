// @ts-check
/**
 * sessionSetting.js — one choice remembered for the browser session (#194): the bot's Elo, the
 * time control, mute. Storage can be blocked (private modes, strict settings), so reading falls
 * back to null and writing quietly does nothing: not remembering a choice is fine.
 */

/**
 * @returns {Storage | undefined} sessionStorage, or undefined where the browser blocks it.
 */
export function browserSessionStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/**
 * @param {string} key - e.g. "knightsky.botElo"
 * @param {Pick<Storage, 'getItem' | 'setItem'> | undefined} storage - browserSessionStorage(),
 *   or a stand-in in tests.
 */
export function sessionSetting(key, storage) {
  return {
    /** @returns {string | null} The saved value, or null if none (or storage is blocked). */
    load() {
      try {
        return storage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },

    /** @param {string} value */
    save(value) {
      try {
        storage?.setItem(key, value);
      } catch {
        // Not remembering is fine.
      }
    },
  };
}
