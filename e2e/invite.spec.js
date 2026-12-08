// @ts-check
// Opening an invitation link while signed out: the first screen a new player sees. The link is
// the sign-in page with ?game=<the invitation's at:// URI>. The page looks the inviting player up
// in three places, and every test answers those requests itself instead of reaching real servers:
//   1. plc.directory: the inviting player's DID document, which names their server (PDS).
//   2. Their server: the invitation record itself (com.atproto.repo.getRecord).
//   3. Bluesky's public AppView: their display name and handle.
// Anything else that leaves 127.0.0.1 is refused, as in signed-out.spec.js.
import { expect, test } from '@playwright/test';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('@playwright/test').Route} Route */

/** The inviting player. A did:plc is "did:plc:" and 24 base32 characters. */
const INVITER = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
/** The player the invitation is for. */
const INVITED = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
/** The inviting player's server. Requests to it are answered here, so it never has to exist. */
const PDS = 'https://pds.example.com';
/** The invitation record's address, which is also the game's ID. */
const INVITE_URI = `at://${INVITER}/app.knightsky.game/3lbcdefghijkl`;
/** The sign-in page opened from an invitation link. */
const INVITE_LINK = `/?game=${encodeURIComponent(INVITE_URI)}`;

/**
 * An invitation as the inviting player's server stores it: they play White, 5 minutes plus 3
 * seconds a move, and no move yet.
 */
const INVITATION = {
  $type: 'app.knightsky.game',
  opponent: INVITED,
  color: 'white',
  pgn: '',
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  status: 'active',
  clock: { initialMs: 300_000, incrementMs: 3_000, remainingMs: 300_000 },
};

/** Browsers refuse cross-origin replies without this, so every faked reply carries it. */
const CORS = { 'access-control-allow-origin': '*' };

/**
 * Answers a request with JSON.
 *
 * @param {Route} route
 * @param {unknown} body
 * @param {number} [status]
 */
function json(route, body, status = 200) {
  return route.fulfill({
    status,
    headers: CORS,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/**
 * Answers the DID lookup: the inviting player's server is PDS.
 *
 * @param {Page} page
 */
async function answerDidLookup(page) {
  // Only the inviter's DID is looked up, so any plc.directory request is for them.
  await page.route(/^https:\/\/plc\.directory\//, (route) =>
    json(route, {
      '@context': ['https://www.w3.org/ns/did/v1'],
      id: INVITER,
      alsoKnownAs: ['at://alice.bsky.social'],
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }],
    }),
  );
}

/**
 * Answers the request for the invitation record.
 *
 * @param {Page} page
 * @param {(route: Route) => Promise<void>} answer
 */
async function answerRecord(page, answer) {
  await page.route(`${PDS}/xrpc/com.atproto.repo.getRecord?*`, answer);
}

/**
 * Answers the request for the invitation record with the record itself.
 *
 * @param {Route} route
 * @param {object} [value] - The record; the normal invitation if left out.
 */
function sendInvitation(route, value = INVITATION) {
  return json(route, { uri: INVITE_URI, cid: 'bafyreiexampleinvitation', value });
}

/**
 * Answers the profile lookup: the inviting player is Alice Liddell, @alice.bsky.social.
 *
 * @param {Page} page
 */
async function answerProfile(page) {
  await page.route('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?*', (route) =>
    json(route, { did: INVITER, handle: 'alice.bsky.social', displayName: 'Alice Liddell' }),
  );
}

/**
 * The error panel's message and Retry button.
 *
 * @param {Page} page
 */
function errorPanel(page) {
  return {
    message: page.locator('#invite-error'),
    retry: page.getByRole('button', { name: 'Retry' }),
  };
}

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes a test adds on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

test.describe('invitation link: loading the invitation', () => {
  test('an invitation shows who sent it, the colour, the time control and how to sign in', async ({
    page,
  }) => {
    // Steps: open an invitation from Alice Liddell, who plays White with 5 minutes plus 3
    // seconds a move, as a visitor who isn't signed in.
    // Expect: the page says "Alice challenged you to a game", shows her name and handle, says the
    // visitor plays Black with "5 min + 3 sec per move", shows the starting board from Black's
    // side, and offers a handle field and a "Sign in to continue" button to accept.
    await answerDidLookup(page);
    await answerRecord(page, (route) => sendInvitation(route));
    await answerProfile(page);

    await page.goto(INVITE_LINK);

    await expect(
      page.getByRole('heading', { name: 'Alice challenged you to a game' }),
    ).toBeVisible();
    await expect(page.locator('#inviter-name')).toHaveText('Alice Liddell');
    await expect(page.locator('#inviter-handle')).toHaveText('@alice.bsky.social');
    await expect(page.locator('#invite-color')).toHaveText('Black');
    await expect(page.locator('#invite-time-control')).toHaveText('5 min + 3 sec per move');
    await expect(page.locator('#invite-board-caption')).toHaveText(
      'Starting position from Black’s side',
    );
    await expect(page.locator('#invite-board.cg-wrap')).toHaveClass(/orientation-black/);
    await expect(
      page.getByRole('textbox', { name: 'Sign in with your handle to accept' }),
    ).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Sign in to continue' })).toBeEnabled();
  });

  test("when the sender's profile can't be loaded, the invitation still shows", async ({
    page,
  }) => {
    // Steps: open the same invitation, but the Bluesky profile lookup fails (it is refused).
    // Expect: the invitation still shows with a general "You’ve been invited to a game" heading,
    // the sender's account ID in place of their handle, and a note that their profile couldn't
    // be loaded, so a missing profile never blocks a game.
    await answerDidLookup(page);
    await answerRecord(page, (route) => sendInvitation(route));

    await page.goto(INVITE_LINK);

    await expect(
      page.getByRole('heading', { name: 'You’ve been invited to a game' }),
    ).toBeVisible();
    await expect(page.locator('#inviter-handle')).toHaveText(INVITER);
    await expect(page.locator('#invite-profile-warning')).toHaveText(
      'The player’s profile could not be loaded. Their account ID is shown instead.',
    );
    await expect(page.getByRole('button', { name: 'Sign in to continue' })).toBeEnabled();
  });
});

test.describe('invitation link: problems', () => {
  test('a link without a proper invitation address says the link is invalid', async ({ page }) => {
    // Steps: open the sign-in page with "?game=" set to something that isn't an invitation
    // address, as a cut-off or mistyped link would be.
    // Expect: the page says the link is invalid and asks for the full link, with no Retry
    // button, because trying again can't fix a broken link.
    await page.goto('/?game=not-an-invitation');

    const { message, retry } = errorPanel(page);
    await expect(message).toHaveText(
      'This invitation link is invalid. Ask the sender for the full invitation link.',
    );
    await expect(retry).toBeHidden();
  });

  test('an invitation that was removed says it could not be found', async ({ page }) => {
    // Steps: open an invitation link whose record the sender's server no longer has (it answers
    // "RecordNotFound", as a real server does for a deleted record).
    // Expect: the page says the invitation could not be found and may have been removed, with no
    // Retry button, because it won't come back by trying again.
    await answerDidLookup(page);
    await answerRecord(page, (route) =>
      json(route, { error: 'RecordNotFound', message: 'Could not locate record' }, 400),
    );

    await page.goto(INVITE_LINK);

    const { message, retry } = errorPanel(page);
    await expect(message).toHaveText(
      'This invitation could not be found. It may have been removed.',
    );
    await expect(retry).toBeHidden();
  });

  test('a record that is not an invitation is refused', async ({ page }) => {
    // Steps: open a link whose record is an acceptance of another invitation (it has a
    // "challenge"), not an invitation. Someone could share their own game record by mistake.
    // Expect: the page says the link doesn't contain a usable invitation, with no Retry button,
    // and shows no way to accept it.
    await answerDidLookup(page);
    await answerRecord(page, (route) =>
      sendInvitation(route, {
        ...INVITATION,
        challenge: { uri: `at://${INVITED}/app.knightsky.game/3labcdefghijk`, cid: 'bafyreiother' },
      }),
    );

    await page.goto(INVITE_LINK);

    const { message, retry } = errorPanel(page);
    await expect(message).toHaveText('This link does not contain a usable invitation.');
    await expect(retry).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sign in to continue' })).toBeHidden();
  });

  test("when the sender's server can't be reached, Retry loads the invitation", async ({
    page,
  }) => {
    // Steps: open an invitation link while the sender's server can't be reached, then press
    // Retry once it can be.
    // Expect: the first time, the page says it could not reach the sender's server and offers
    // Retry. After Retry, the invitation shows as normal, without reloading the page.
    let reachable = false;
    await answerDidLookup(page);
    await answerRecord(page, (route) =>
      reachable ? sendInvitation(route) : route.abort('connectionrefused'),
    );
    await answerProfile(page);

    await page.goto(INVITE_LINK);

    const { message, retry } = errorPanel(page);
    await expect(message).toHaveText(
      'Could not reach the inviting player’s server. Check your connection and try again.',
    );
    await expect(retry).toBeVisible();

    reachable = true;
    await retry.click();

    await expect(
      page.getByRole('heading', { name: 'Alice challenged you to a game' }),
    ).toBeVisible();
    await expect(message).toBeHidden();
  });
});
