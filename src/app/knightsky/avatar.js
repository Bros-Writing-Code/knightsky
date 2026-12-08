// @ts-check
// Draws a player's avatar: a letter, then their Bluesky picture if they have one.
import { getProfile } from '../../atproto/auth.js';

/**
 * Shows a name initial until an HTTPS avatar image loads successfully.
 * @param {HTMLElement} node Avatar container.
 * @param {string} name
 * @param {string} [url]
 */
export function showAvatar(node, name, url) {
  node.textContent = name.charAt(0).toUpperCase() || '?';
  if (!url || !/^https:\/\//i.test(url)) {
    return;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.addEventListener('load', () => node.replaceChildren(img));
  img.src = url;
}

/**
 * Looks up a player and shows their avatar, with the first letter of their handle as the fallback.
 * If the lookup fails, the node keeps what it already shows.
 * @param {HTMLElement} node Avatar container.
 * @param {string} did
 */
export async function loadAvatar(node, did) {
  try {
    const { handle, avatar } = await getProfile(did);
    showAvatar(node, handle, avatar);
  } catch (error) {
    console.warn('Could not load the avatar', error);
  }
}
