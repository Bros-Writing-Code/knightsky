// @ts-check
// The Profile page while signed in (#237): the large picture beside the name and the profile logo
// at the top right, which now shares its code with My games. The player is faked by signedIn.js,
// and anything else that leaves 127.0.0.1 is refused.
import { expect, test } from '@playwright/test';
import { AVATAR, PLAYER, answerAvatar, answerProfile, signInAsPlayer } from './signedIn.js';

const PROFILE = '/knightsky/profile.html';

test.beforeEach(async ({ context, page }) => {
  // Refuse anything outside the dev server. Routes added on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
  await signInAsPlayer(page);
});

/**
 * The large picture beside the name, and the profile logo at the top right.
 *
 * @param {import('@playwright/test').Page} page
 */
function avatars(page) {
  return {
    large: page.locator('#avatar'),
    logo: page.getByRole('link', { name: 'Your profile' }),
  };
}

test.describe('Profile: the player pictures', () => {
  test('without a picture, the large one uses the display name and the logo the handle', async ({
    page,
  }) => {
    // Steps: open the Profile page as a player with no profile picture, whose display name is
    // "Zoe Quinn" and whose handle is ali.bsky.social.
    // Expect: the name "Zoe Quinn" and "@ali.bsky.social" show; the large picture shows "Z", from
    // the display name, and the logo shows "A", from the handle, the same as on My games.
    await answerProfile(page, { handle: 'ali.bsky.social', displayName: 'Zoe Quinn' });

    await page.goto(PROFILE);

    await expect(page.getByRole('heading', { name: 'Zoe Quinn' })).toBeVisible();
    await expect(page.locator('#handle')).toHaveText('@ali.bsky.social');
    const { large, logo } = avatars(page);
    await expect(large).toHaveText('Z');
    await expect(logo).toHaveText('A');
  });

  test('with a picture, both show it', async ({ page }) => {
    // Steps: open the Profile page as a player who has a Bluesky profile picture.
    // Expect: the large picture and the logo both show their picture instead of a letter.
    await answerProfile(page, {
      handle: 'ali.bsky.social',
      displayName: 'Zoe Quinn',
      avatar: AVATAR,
    });
    await answerAvatar(page);

    await page.goto(PROFILE);

    const { large, logo } = avatars(page);
    await expect(large.locator('img')).toHaveAttribute('src', AVATAR);
    await expect(logo.locator('img')).toHaveAttribute('src', AVATAR);
  });

  test('when the profile lookup fails, the page shows the account ID and "?"', async ({ page }) => {
    // Steps: open the Profile page while Bluesky's profile lookup can't be reached.
    // Expect: the page still opens, with the player's account ID as the name, a note that the
    // Bluesky profile is unavailable, and "?" in both the large picture and the logo.
    await page.goto(PROFILE);

    await expect(page.locator('#bio')).toHaveText('Bluesky profile unavailable.');
    await expect(page.getByRole('heading', { name: PLAYER })).toBeVisible();
    const { large, logo } = avatars(page);
    await expect(large).toHaveText('?');
    await expect(logo).toHaveText('?');
  });
});
