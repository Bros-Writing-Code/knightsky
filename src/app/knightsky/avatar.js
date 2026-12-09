// @ts-check
// Draws a player's avatar: a letter, then their Bluesky picture if they have one.
import { getProfile } from '../../atproto/auth.js';

const AVATAR_COLORS = ['#6B4E9E', '#8A5A2B', '#436B28', '#2F6A7A', '#7A2F4F', '#3D5A99', '#8A3D6B'];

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

/**
 * Picks a stable avatar colour from a handle, so a player keeps their colour.
 * @param {string} handle
 */
export function avatarColor(handle) {
  let hash = 0;
  for (const char of handle) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}
