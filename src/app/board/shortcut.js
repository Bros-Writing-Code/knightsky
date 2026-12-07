// @ts-check
/**
 * shortcut.js — one check for the board's keyboard shortcuts (#194): F to flip, Escape to close
 * the game-over panel or the promotion picker. Shared by every board page.
 */

/** Fields where a key is typing, not a shortcut. */
const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];

/**
 * Whether a key press is the shortcut `key`: the same key, either case, with no Ctrl, Cmd or Alt
 * held (so Ctrl+F still finds in the page), not a repeat from holding the key down (#196), and a
 * letter key not typed into a form field.
 *
 * @param {Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat' | 'target'>} event
 * @param {string} key - e.g. "f" or "Escape"
 * @returns {boolean}
 */
export function isShortcut(event, key) {
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  if (event.key.toLowerCase() !== key.toLowerCase() || modified || event.repeat) {
    return false;
  }
  const tag = /** @type {HTMLElement | null} */ (event.target)?.tagName ?? '';
  return key.length > 1 || !TYPING_TAGS.includes(tag);
}
