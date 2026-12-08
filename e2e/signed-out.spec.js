// @ts-check
// What a visitor without an account sees: the sign-in form and its errors, and every page that
// needs a session sending them back to sign in. None of these tests signs in, and none reaches a
// real server: requests that leave 127.0.0.1 are refused, and the one the sign-in error needs is
// answered here.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** The app version, which the demo's footer shows. package.json is the only place it lives. */
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server, so a test can't pass or fail on a real server.
  // Routes added later in a test are checked first, so a test can still answer one itself.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * Waits for the sign-in page to finish checking for a session and show the form.
 *
 * @param {import('@playwright/test').Page} page
 */
async function expectSignInForm(page) {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Handle' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue →' })).toBeEnabled();
}

test.describe('signed out: the sign-in page', () => {
  test('the page finishes checking for a session and shows the form', async ({ page }) => {
    // Steps: open the sign-in page as someone who has never signed in on this browser.
    // Expect: the "Checking your session…" note goes away, and the sign-in form appears with a
    // handle field, a Continue button, and a link to play the computer without an account.
    await page.goto('/');

    await expectSignInForm(page);
    await expect(page.locator('#checking')).toBeHidden();
    await expect(
      page.getByRole('link', { name: 'Play the computer without signing in' }),
    ).toBeVisible();
  });

  test('a handle with nothing in it asks for one', async ({ page }) => {
    // Steps: open the sign-in page, type only "@" in the handle field, and press Continue.
    // ("@" gets past the browser's own "fill in this field" check, which an empty field doesn't.)
    // Expect: the page says "Enter your handle to continue." and puts the cursor back in the
    // handle field, without leaving the page.
    await page.goto('/');
    await expectSignInForm(page);
    const handle = page.getByRole('textbox', { name: 'Handle' });

    await handle.fill('@');
    await page.getByRole('button', { name: 'Continue →' }).click();

    await expect(page.getByRole('alert')).toHaveText('Enter your handle to continue.');
    await expect(handle).toBeFocused();
    await expect(page).toHaveURL('/');
  });

  test('a handle that does not exist shows an error and lets the visitor try again', async ({
    page,
  }) => {
    // Steps: open the sign-in page, type a handle nobody has, and press Continue. Bluesky's
    // handle lookup is answered here with its real "Unable to resolve handle" reply.
    // Expect: the visitor stays on the page and sees "Could not sign in. Check your handle or
    // connection and try again.", and the Continue button works again for a second try.
    await page.route('https://bsky.social/xrpc/com.atproto.identity.resolveHandle?*', (route) =>
      route.fulfill({
        status: 400,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ error: 'InvalidRequest', message: 'Unable to resolve handle' }),
      }),
    );
    await page.goto('/');
    await expectSignInForm(page);

    await page.getByRole('textbox', { name: 'Handle' }).fill('nobody.bsky.social');
    await page.getByRole('button', { name: 'Continue →' }).click();

    await expect(page.getByRole('alert')).toHaveText(
      'Could not sign in. Check your handle or connection and try again.',
    );
    await expect(page.getByRole('button', { name: 'Continue →' })).toBeEnabled();
    await expect(page).toHaveURL('/');
  });
});

test.describe('signed out: pages that need an account', () => {
  for (const [name, path] of [
    ['the home page', '/home.html'],
    ['the profile page', '/knightsky/profile.html'],
  ]) {
    test(`${name} sends the visitor to sign in`, async ({ page }) => {
      // Steps: open the page directly, as someone who isn't signed in.
      // Expect: the visitor is taken to the sign-in page and sees the sign-in form, instead of
      // an empty or broken account page.
      await page.goto(path);

      await expect(page).toHaveURL('/');
      await expectSignInForm(page);
    });
  }

  test('the Play page explains that online games need an account', async ({ page }) => {
    // Steps: open the Play page without "?mode=bot", as someone who isn't signed in.
    // Expect: the "Your online games" panel says "Sign in to see your online games.", the
    // status under the board says "Sign in to play online.", and the "Sign in to play online"
    // link takes the visitor to the sign-in page.
    await page.goto('/play.html');

    await expect(page.getByRole('heading', { name: 'Your online games' })).toBeVisible();
    await expect(page.locator('#online-message')).toHaveText('Sign in to see your online games.');
    await expect(page.locator('#game-status')).toHaveText('Sign in to play online.');

    await page.getByRole('link', { name: 'Sign in to play online' }).click();

    await expect(page).toHaveURL('/');
    await expectSignInForm(page);
  });

  test('challenging a player from My games asks the visitor to sign in', async ({ page }) => {
    // Steps: open My games as someone who isn't signed in, press "Challenge a player", then
    // press the "Sign in" link in the window that opens.
    // Expect: the window says "Sign in with your handle to challenge a player." instead of
    // showing the challenge form, and its "Sign in" link goes to the sign-in page.
    await page.goto('/knightsky/my-games.html');

    await page.getByRole('button', { name: 'Challenge a player' }).click();

    const dialog = page.getByRole('dialog', { name: 'Challenge a player' });
    await expect(dialog).toContainText('Sign in with your handle to challenge a player.');
    await expect(dialog.getByRole('textbox')).toHaveCount(0);

    await dialog.getByRole('link', { name: 'Sign in' }).click();

    await expect(page).toHaveURL('/');
    await expectSignInForm(page);
  });
});

test.describe('signed out: the app version', () => {
  test("the demo's footer shows the version from package.json", async ({ page }) => {
    // Steps: open the demo page.
    // Expect: the footer reads "Knightsky v" and the version in package.json, so the version
    // players see always matches the release, with no hand edit to the page.
    await page.goto('/chessground-demo/');

    await expect(page.getByRole('contentinfo')).toHaveText(`Knightsky v${version}`);
  });
});
