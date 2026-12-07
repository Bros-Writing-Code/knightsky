// @ts-check
/**
 * shortcut.js — one check for the board's keyboard shortcuts (#194): F to flip, Escape to close
 * the game-over panel or the promotion picker. Shared by every board page.
 */

/** Fields where a key is typing, not a shortcut. */
const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];

/**
 * Whether a key press is the shortcut `key`: the same key, either case, with no Ctrl or Cmd held
 * (so Ctrl+F still finds in the page), and a letter key not typed into a form field.
 *
 * @param {Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'target'>} event
 * @param {string} key - e.g. "f" or "Escape"
 * @returns {boolean}
 */
export function isShortcut(event, key) {
  if (event.key.toLowerCase() !== key.toLowerCase() || event.ctrlKey || event.metaKey) {
    return false;
  }
  const tag = /** @type {HTMLElement | null} */ (event.target)?.tagName ?? '';
  return key.length > 1 || !TYPING_TAGS.includes(tag);
}
