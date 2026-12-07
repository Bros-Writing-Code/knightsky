// Loads the signed-in player's avatar for pages with a profile link in the header.

import { initAuth, getProfile } from '../../atproto/auth.js';

/**
 * Restores the session and fills the navigation avatar, if present.
 * Keeps the existing placeholder when signed out or when the profile lookup fails.
 * @returns {Promise<void>} Resolves after the lookup and image setup, not image loading.
 */
export async function loadProfileAvatar() {
  const avatar = document.getElementById('nav-avatar');
  if (!avatar) {
    return;
  }

  try {
    const session = await initAuth();
    if (!session) {
      return;
    }

    const profile = await getProfile(session.sub);
    const name = profile.displayName || profile.handle;

    avatar.textContent = name.charAt(0).toUpperCase();

    if (profile.avatar) {
      const img = document.createElement('img');
      img.alt = '';

      // Keep the initial visible until the image has actually loaded.
      img.addEventListener('load', () => {
        avatar.replaceChildren(img);
      });

      img.src = profile.avatar;
    }
  } catch (error) {
    console.warn('Could not load profile avatar:', error);
  }
}
