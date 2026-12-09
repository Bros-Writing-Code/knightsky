// @ts-check
// Invites while signed in, with a fake server that accepts writes (fakeServer.js): sending a
// challenge from My games, Bob accepting it, copying and cancelling an invite on the Play page,
// and accepting Bob's invitation from its link. Bob is played by the test (games.js). Anything else
// that leaves 127.0.0.1 is refused.
import { expect, test } from '@playwright/test';
import { json, nextTid, stored } from './fakeServer.js';
import { BOB, BOB_PROFILE, GAME, Opponent, acceptanceUri, newGame } from './games.js';
import { PLAYER, answerProfiles, signInAsPlayer } from './signedIn.js';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('./fakeServer.js').StoredRecord} StoredRecord */

const MY_GAMES = '/knightsky/my-games.html';

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes added on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * Answers Bob's and the player's profile lookups, by DID and by handle.
 *
 * @param {Page} page
 */
async function answerPlayers(page) {
  await answerProfiles(page, {
    [BOB]: BOB_PROFILE,
    'bob.bsky.social': { did: BOB, ...BOB_PROFILE },
    [PLAYER]: { handle: 'ali.bsky.social', displayName: 'Ali Example' },
  });
}

/** An untimed invitation from the player to Bob, where the player is White. */
function myInvite() {
  return stored(`at://${PLAYER}/${GAME}/${nextTid()}`, newGame({ opponent: BOB, color: 'white' }));
}

/**
 * The Play page with one game.
 *
 * @param {StoredRecord} record
 */
function playUrl(record) {
  return `/play.html?game=${encodeURIComponent(record.uri)}`;
}

/**
 * Opens My games, opens "Challenge a player" and types Bob's handle.
 *
 * @param {Page} page
 */
async function challengeBob(page) {
  await page.goto(MY_GAMES);
  // A click before the account is loaded does nothing, so wait until the lists are.
  await expect(page.locator('#games-status')).toHaveText('Games appear here as they are found.', {
    timeout: 10_000,
  });
  await page.getByRole('button', { name: 'Challenge a player' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Opponent').fill('bob.bsky.social');
  return dialog;
}

/**
 * The selected open invite's card on the Play page (#257), with Copy and Cancel invite.
 *
 * @param {Page} page
 */
function inviteCard(page) {
  return page.locator('#online-invite');
}

/** @param {Page} page */
function onlineList(page) {
  return page.locator('#online-games-list');
}

test.describe('invites: sending a challenge from My games', () => {
  test('the challenge is saved as an invitation to Bob, and its link is shown', async ({
    page,
  }) => {
    // Steps: on My games, click "Challenge a player", type bob.bsky.social, choose White and 5+0,
    // and click "Create invite for @bob.bsky.social".
    // Expect: the dialog says "One More Step...", that the invite is "Not sent yet", and shows an
    // invite link to the new game (#257). The server holds one new game record in my repo: an
    // invitation to Bob where I play White with 5 minutes each and no increment, and no moves.
    const server = await signInAsPlayer(page);
    await answerPlayers(page);
    const dialog = await challengeBob(page);
    await dialog.getByText('White', { exact: true }).click();
    await dialog.getByLabel('Time control').selectOption('5+0');
    await dialog.getByRole('button', { name: /^Create invite for/ }).click();

    await expect(dialog.getByRole('heading')).toHaveText('One More Step...');
    await expect(dialog).toContainText('Not sent yet');
    await expect(dialog).not.toContainText('Challenge sent');
    const [invite] = server.list(PLAYER);
    expect(server.list(PLAYER)).toHaveLength(1);
    expect(invite.value).toMatchObject({
      opponent: BOB,
      color: 'white',
      pgn: '',
      status: 'active',
      clock: { initialMs: 300_000, incrementMs: 0, remainingMs: 300_000 },
    });
    expect(invite.value.challenge).toBeUndefined();
    await expect(dialog.getByLabel('Invite link', { exact: true })).toHaveValue(
      new RegExp(`\\?game=${encodeURIComponent(invite.uri).replace(/[.]/g, '\\.')}$`),
    );
  });

  test('Copy invite link copies the link and moves on to sending it to Bob', async ({
    page,
    context,
  }) => {
    // Steps: create an invite to Bob from My games, then click "Copy invite link" (#257).
    // Expect: the clipboard holds the invite's link, and the dialog says "Link copied!" and
    // "...Now send it to Bob", with Done and Challenge someone else.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const server = await signInAsPlayer(page);
    await answerPlayers(page);
    const dialog = await challengeBob(page);
    await dialog.getByRole('button', { name: /^Create invite for/ }).click();
    await expect(dialog.getByRole('heading')).toHaveText('One More Step...');

    await dialog.getByRole('button', { name: 'Copy invite link' }).click();

    await expect(dialog.getByRole('heading')).toHaveText('Link copied!');
    await expect(dialog).toContainText('...Now send it to Bob');
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible();
    const [invite] = server.list(PLAYER);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(copied).searchParams.get('game')).toBe(invite.uri);
  });

  test('when Bob accepts, My games shows the game as my move', async ({ page }) => {
    // Steps: open My games with an untimed invite to Bob that he hasn't accepted, then Bob
    // accepts it.
    // Expect: the correspondence card says "Awaiting acceptance", then "Your move" (I play
    // White), without reloading the page.
    const invite = myInvite();
    const server = await signInAsPlayer(page, { records: [invite] });
    await answerPlayers(page);
    await page.goto(MY_GAMES);
    const card = page.getByRole('list', { name: 'Correspondence games' }).getByRole('link');
    await expect(card).toContainText('Awaiting acceptance');

    Opponent.accept(server, invite.uri);

    await expect(card).toContainText('Your move');
  });
});

test.describe('invites: on the Play page', () => {
  test('Copy invite link copies the link to the game', async ({ page, context }) => {
    // Steps: open the Play page with an invite to Bob he hasn't accepted, and click
    // "Copy invite link" on its card.
    // Expect: the list says "Waiting for Bob" and the card "Not sent yet" (#257). After the
    // click, the card says "Link copied! Now send it to Bob", and the clipboard holds the sign-in
    // page's link with ?game=<the invite's address>.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const invite = myInvite();
    await signInAsPlayer(page, { records: [invite] });
    await answerPlayers(page);
    await page.goto(playUrl(invite));
    await expect(onlineList(page)).toContainText('Waiting for Bob');
    await expect(inviteCard(page)).toContainText('Invite to Bob Example');
    await expect(inviteCard(page)).toContainText('Not sent yet');

    await inviteCard(page).getByRole('button', { name: 'Copy invite link' }).click();

    await expect(inviteCard(page)).toContainText('Link copied! Now send it to Bob');
    await expect(inviteCard(page).getByRole('button', { name: 'Copy again' })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(copied).searchParams.get('game')).toBe(invite.uri);
  });

  test('Cancel invite needs a second click, then deletes the invitation', async ({ page }) => {
    // Steps: open the Play page with an invite to Bob he hasn't accepted, click Cancel invite
    // once, then again.
    // Expect: the first click only asks "Confirm cancel?" and writes nothing. After the second,
    // the invitation is deleted from the server, the list says "Invite cancelled." and the game
    // is gone from it.
    const invite = myInvite();
    const server = await signInAsPlayer(page, { records: [invite] });
    await answerPlayers(page);
    await page.goto(playUrl(invite));
    const cancel = inviteCard(page).locator('.cancel-invite');

    await cancel.click();
    await expect(cancel).toHaveText('Confirm cancel?');
    expect(server.writes).toEqual([]);
    await cancel.click();

    await expect(page.locator('#online-message')).toHaveText('Invite cancelled.');
    await expect(onlineList(page).getByRole('button')).toHaveCount(0);
    expect(server.get(invite.uri)).toBeUndefined();
    expect(server.writes.map((w) => w.method)).toEqual(['com.atproto.repo.deleteRecord']);
  });
});

test.describe('invites: cancelling elsewhere', () => {
  test('an invite cancelled in one tab leaves the list in the other', async ({ page, context }) => {
    // Steps: open the same invite on the Play page in two tabs, and cancel it in the first.
    // Expect: the second tab's list drops the game too, because the server's feed tells it the
    // record was deleted.
    const invite = myInvite();
    const server = await signInAsPlayer(page, { records: [invite] });
    await answerPlayers(page);
    const other = await context.newPage();
    await signInAsPlayer(other, { server });
    await answerPlayers(other);
    await page.goto(playUrl(invite));
    await other.goto(playUrl(invite));
    await expect(onlineList(other)).toContainText('Waiting for Bob');

    const cancel = inviteCard(page).locator('.cancel-invite');
    await cancel.click();
    await cancel.click();

    await expect(onlineList(other).getByRole('button')).toHaveCount(0);
  });

  test('an invite Bob already accepted is not cancelled', async ({ page }) => {
    // Steps: open the Play page with an invite to Bob, who accepted it a moment ago but whose
    // acceptance hasn't reached the page yet; cancel it with two clicks.
    // Expect: the list says the invite could not be cancelled because Bob accepted it, and the
    // invitation stays on the server.
    const invite = myInvite();
    const value = newGame({
      opponent: PLAYER,
      color: 'black',
      challenge: { uri: invite.uri, cid: invite.cid },
    });
    const accepted = stored(acceptanceUri(invite.uri), value);
    const server = await signInAsPlayer(page, { records: [invite, accepted] });
    await answerPlayers(page);
    // The page finds acceptances by listing Bob's records, so that listing leaves it out, as if
    // Bob accepted just after it. Only the check Cancel invite makes, which reads the
    // acceptance's own address, finds it.
    await page.route(/com\.atproto\.repo\.listRecords\?.*repo=did%3Aplc%3Ad/, (route) =>
      json(route, { records: [] }),
    );
    await page.goto(playUrl(invite));
    await expect(onlineList(page)).toContainText('Waiting for Bob');

    const cancel = inviteCard(page).locator('.cancel-invite');
    await cancel.click();
    await cancel.click();

    await expect(page.locator('#online-message')).toContainText('Could not cancel the invite');
    expect(server.get(invite.uri)).toBeDefined();
  });
});

test.describe("invites: accepting Bob's invitation while signed in", () => {
  test('Accept and play saves my acceptance and opens the game', async ({ page }) => {
    // Steps: open the link to Bob's untimed invitation, where Bob plays White, and click
    // "Accept and play"; then Bob plays 1. e4.
    // Expect: the Play page opens with that game. The server holds my acceptance: a game record
    // where I play Black against Bob, pointing at his invitation. Bob's move then shows up and
    // it is my move. There is no "Not sent yet" invite card for his invite.
    const invitation = stored(
      `at://${BOB}/${GAME}/${nextTid()}`,
      newGame({ opponent: PLAYER, color: 'white' }),
    );
    const server = await signInAsPlayer(page, { records: [invitation] });
    await answerPlayers(page);
    await page.goto(`/?game=${encodeURIComponent(invitation.uri)}`);

    await page.getByRole('button', { name: 'Accept and play' }).click();

    await expect(page).toHaveURL(playUrl(invitation));
    const [mine] = server.list(PLAYER);
    expect(mine.value).toMatchObject({
      opponent: BOB,
      color: 'black',
      challenge: { uri: invitation.uri, cid: invitation.cid },
      pgn: '',
    });
    const status = page.locator('#game-status');
    await expect(status).toHaveText('Waiting for the opponent to move.');
    // Bob's invite has no link for me to send, so it gets no invite card (#257).
    await expect(inviteCard(page)).toBeHidden();

    // Bob's own copy of the app moves on his invitation record.
    new Opponent(server, mine.uri, invitation.uri).play('e2e4');

    await expect(status).toHaveText('Your move.');
  });
});
