import { initAuth, getProfile } from '../../atproto/auth.js';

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

      img.addEventListener('load', () => {
        avatar.replaceChildren(img);
      });

      img.src = profile.avatar;
    }
  } catch (error) {
    console.warn('Could not load profile avatar:', error);
  }
}
