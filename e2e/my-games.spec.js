// @ts-check
// My games while signed in: the profile logo at the top right (#237) and the lists of the
// player's games, read from their game records (#235). The player and their server are faked by
// signedIn.js, and anything else that leaves 127.0.0.1 is refused.
import { expect, test } from '@playwright/test';
import {
  AVATAR,
  PLAYER,
  answerAvatar,
  answerProfile,
  answerProfiles,
  signInAsPlayer,
} from './signedIn.js';

/** @typedef {import('./signedIn.js').StoredRecord} StoredRecord */

const MY_GAMES = '/knightsky/my-games.html';

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes added on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * The profile logo at the top right.
 *
 * @param {import('@playwright/test').Page} page
 */
function logo(page) {
  return page.getByRole('link', { name: 'Your profile' });
}

test.describe('My games: the profile logo', () => {
  test.beforeEach(async ({ page }) => {
    await signInAsPlayer(page);
  });

  test("the logo shows the player's Bluesky picture", async ({ page }) => {
    // Steps: open My games as a signed-in player who has a Bluesky profile picture.
    // Expect: the logo at the top right shows their picture instead of a letter.
    await answerProfile(page, { handle: 'ali.bsky.social', avatar: AVATAR });
    await answerAvatar(page);

    await page.goto(MY_GAMES);

    await expect(logo(page).locator('img')).toHaveAttribute('src', AVATAR);
    await expect(logo(page)).toHaveText('');
  });

  test('without a picture, the logo shows the first letter of the handle', async ({ page }) => {
    // Steps: open My games as a player with no profile picture, whose display name is "Zoe Quinn"
    // and whose handle is ali.bsky.social.
    // Expect: the logo shows "A", the first letter of the handle (not "Z" from the display name).
    await answerProfile(page, { handle: 'ali.bsky.social', displayName: 'Zoe Quinn' });

    await page.goto(MY_GAMES);

    await expect(logo(page)).toHaveText('A');
    await expect(logo(page).locator('img')).toHaveCount(0);
  });

  test("when the picture can't be loaded, the logo keeps the letter", async ({ page }) => {
    // Steps: open My games as a player whose profile names a picture, but the picture itself
    // can't be downloaded (it answers "not found").
    // Expect: the logo shows "A" from the handle, never a broken image.
    await answerProfile(page, { handle: 'ali.bsky.social', avatar: AVATAR });
    await answerAvatar(page, { found: false });
    const pictureFailed = page.waitForResponse(AVATAR);

    await page.goto(MY_GAMES);
    await pictureFailed;

    await expect(logo(page)).toHaveText('A');
    await expect(logo(page).locator('img')).toHaveCount(0);
  });

  test('when the profile lookup fails, the logo shows "?" and the page still works', async ({
    page,
  }) => {
    // Steps: open My games while Bluesky's profile lookup can't be reached.
    // Expect: the logo stays "?", and the rest of the page still loads, with its "Challenge a
    // player" button, so a missing profile never blocks the player.
    const lookupFailed = page.waitForEvent('requestfailed', (request) =>
      request.url().includes('app.bsky.actor.getProfile'),
    );

    await page.goto(MY_GAMES);
    await lookupFailed;

    await expect(logo(page)).toHaveText('?');
    await expect(page.getByRole('button', { name: 'Challenge a player' })).toBeVisible();
  });

  test('the logo opens the Profile page', async ({ page }) => {
    // Steps: open My games as a signed-in player and click the logo.
    // Expect: the Profile page opens with the player still signed in, showing their name.
    await answerProfile(page, { handle: 'ali.bsky.social', displayName: 'Zoe Quinn' });
    await page.goto(MY_GAMES);

    await logo(page).click();

    await expect(page).toHaveURL('/knightsky/profile.html');
    await expect(page.getByRole('heading', { name: 'Zoe Quinn' })).toBeVisible();
  });
});

/** The two opponents. Every player's records live on the same fake server. */
const BOB = 'did:plc:dddddddddddddddddddddddd';
const CARA = 'did:plc:eeeeeeeeeeeeeeeeeeeeeeee';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** A record version ID. Its format is checked where an acceptance refers to an invitation. */
const CID = 'bafyreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
/** 5 minutes plus 3 seconds a move, before anyone has moved. */
const FIVE_PLUS_THREE = { initialMs: 300_000, incrementMs: 3_000, remainingMs: 300_000 };

/**
 * An invitation the player sent: their own game record, with no moves yet.
 *
 * @param {string} rkey the record key; record keys sort by the time they were made
 * @param {{ opponent: string, color?: 'white' | 'black', timed?: boolean, ended?: boolean }} game
 * @returns {StoredRecord}
 */
function invitation(rkey, { opponent, color = 'white', timed = false, ended = false }) {
  return {
    uri: `at://${PLAYER}/app.knightsky.game/${rkey}`,
    cid: CID,
    value: {
      $type: 'app.knightsky.game',
      opponent,
      color,
      pgn: '',
      fen: START,
      ...(ended
        ? { status: 'ended', termination: 'resignation', result: 'win' }
        : { status: 'active' }),
      ...(timed ? { clock: FIVE_PLUS_THREE } : {}),
    },
  };
}

/**
 * The opponent's acceptance of an invitation: their own record, made after it, pointing at it.
 *
 * @param {StoredRecord} invite
 * @param {string} rkey must sort after the invitation's
 * @returns {StoredRecord}
 */
function acceptance(invite, rkey) {
  const { opponent, color, clock } = invite.value;
  return {
    uri: `at://${opponent}/app.knightsky.game/${rkey}`,
    cid: CID,
    value: {
      $type: 'app.knightsky.game',
      opponent: PLAYER,
      color: color === 'white' ? 'black' : 'white',
      challenge: { uri: invite.uri, cid: invite.cid },
      pgn: '',
      fen: START,
      status: 'active',
      ...(clock ? { clock } : {}),
    },
  };
}

/**
 * The link a game's card opens: the Play page with that game.
 *
 * @param {StoredRecord} invite
 */
function playLink(invite) {
  return `../play.html?game=${encodeURIComponent(invite.uri)}`;
}

/**
 * The status line above the lists, and the two lists.
 *
 * @param {import('@playwright/test').Page} page
 */
function lists(page) {
  return {
    status: page.locator('#games-status'),
    correspondence: page.getByRole('list', { name: 'Correspondence games' }),
  };
}

/** My games waits up to 3 seconds for games before it says there are none. */
const LOADED = { timeout: 10_000 };

test.describe('My games: empty lists', () => {
  test('with no games, both lists say there are none', async ({ page }) => {
    // Steps: open My games as a signed-in player with no game records.
    // Expect: once loading ends, the page says "Games appear here as they are found.", the live
    // list says "No live games right now." and the correspondence list "No correspondence games
    // yet."
    await signInAsPlayer(page);

    await page.goto(MY_GAMES);

    const { status } = lists(page);
    await expect(status).toHaveText('Games appear here as they are found.', LOADED);
    await expect(page.getByText('No live games right now.')).toBeVisible();
    await expect(page.getByText('No correspondence games yet.')).toBeVisible();
  });

  test('finished games are not listed', async ({ page }) => {
    // Steps: open My games as a player whose only game has ended (they won by resignation).
    // Expect: once loading ends, neither list shows it: there are no live or correspondence
    // games.
    await signInAsPlayer(page, {
      records: [invitation('3lbcdefgaaaaa', { opponent: BOB, ended: true })],
    });

    await page.goto(MY_GAMES);

    await expect(lists(page).status).toHaveText('Games appear here as they are found.', LOADED);
    await expect(page.getByText('No live games right now.')).toBeVisible();
    await expect(page.getByText('No correspondence games yet.')).toBeVisible();
  });
});

test.describe('My games: games in the lists', () => {
  test('a timed invite nobody accepted yet shows as a live game awaiting acceptance', async ({
    page,
  }) => {
    // Steps: open My games as a player who invited Bob to a 5 min + 3 sec game that Bob hasn't
    // accepted.
    // Expect: a live game card against Bob Example (@bob.bsky.social) says "5 min + 3 sec · move
    // 1" and "Awaiting acceptance", and its "Back to the board" button opens that game on the
    // Play page.
    const invite = invitation('3lbcdefgaaaaa', { opponent: BOB, timed: true });
    await signInAsPlayer(page, { records: [invite] });
    await answerProfiles(page, {
      [BOB]: { handle: 'bob.bsky.social', displayName: 'Bob Example' },
    });

    await page.goto(MY_GAMES);

    const card = page.getByRole('article', { name: 'Live game 1 of 1 against Bob Example' });
    await expect(card).toContainText('5 min + 3 sec · move 1');
    await expect(card).toContainText('@bob.bsky.social');
    await expect(card).toContainText('Awaiting acceptance');
    await expect(card.getByRole('link', { name: 'Back to the board' })).toHaveAttribute(
      'href',
      playLink(invite),
    );
  });

  test('an untimed invite shows under Correspondence', async ({ page }) => {
    // Steps: open My games as a player who invited Bob to a game with no time limit, which Bob
    // hasn't accepted.
    // Expect: the Correspondence list has one card against Bob Example that says "No moves yet"
    // and "Awaiting acceptance", and links to that game on the Play page. There's no live game.
    const invite = invitation('3lbcdefgaaaaa', { opponent: BOB });
    await signInAsPlayer(page, { records: [invite] });
    await answerProfiles(page, {
      [BOB]: { handle: 'bob.bsky.social', displayName: 'Bob Example' },
    });

    await page.goto(MY_GAMES);

    const card = lists(page).correspondence.getByRole('link');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('Bob Example');
    await expect(card).toContainText('No moves yet');
    await expect(card).toContainText('Awaiting acceptance');
    await expect(card).toHaveAttribute('href', playLink(invite));
    await expect(page.getByText('No live games right now.')).toBeVisible(LOADED);
  });

  test('accepted games say whose move it is', async ({ page }) => {
    // Steps: open My games as a player with two accepted games and no moves yet: a timed one
    // against Bob where the player is White, and an untimed one against Cara where the player is
    // Black.
    // Expect: the live game against Bob says "Your move", since White moves first, and the
    // correspondence game against Cara says "Their move".
    const withBob = invitation('3lbcdefgaaaaa', { opponent: BOB, color: 'white', timed: true });
    const withCara = invitation('3lbcdefgbbbbb', { opponent: CARA, color: 'black' });
    await signInAsPlayer(page, {
      records: [
        withBob,
        withCara,
        acceptance(withBob, '3lbcdefgccccc'),
        acceptance(withCara, '3lbcdefgddddd'),
      ],
    });
    await answerProfiles(page, {
      [BOB]: { handle: 'bob.bsky.social', displayName: 'Bob Example' },
      [CARA]: { handle: 'cara.bsky.social', displayName: 'Cara Example' },
    });

    await page.goto(MY_GAMES);

    await expect(
      page.getByRole('article', { name: 'Live game 1 of 1 against Bob Example' }),
    ).toContainText('Your move');
    const caraCard = lists(page).correspondence.getByRole('link');
    await expect(caraCard).toContainText('Cara Example');
    await expect(caraCard).toContainText('Their move');
  });
});

test.describe('My games: problems loading', () => {
  test("when an opponent's profile can't be loaded, their account ID shows", async ({ page }) => {
    // Steps: open My games as a player with an untimed invite to Bob, while Bluesky's profile
    // lookup can't be reached.
    // Expect: the card still shows, with Bob's account ID in place of his name.
    await signInAsPlayer(page, { records: [invitation('3lbcdefgaaaaa', { opponent: BOB })] });

    await page.goto(MY_GAMES);

    await expect(lists(page).correspondence.getByRole('link')).toContainText(BOB);
  });

  test("when the player's server can't be reached, the page says so", async ({ page }) => {
    // Steps: open My games while the player's server refuses every connection.
    // Expect: the status line above the lists starts with "Could not update games", instead of
    // looking like the player has no games.
    await signInAsPlayer(page, { reachable: false });

    await page.goto(MY_GAMES);

    await expect(lists(page).status).toContainText('Could not update games', LOADED);
  });
});

/** The fake time the clock tests run at. */
const NOW = Date.parse('2026-12-08T12:00:00Z');
/** The position after 1. e4. */
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

/**
 * A game record after its owner played 1. e4 `secondsAgo` seconds before NOW. White's clock only
 * starts with White's first move, so it still has 5 minutes, plus the 3-second increment.
 *
 * @param {StoredRecord} record
 * @param {number} secondsAgo
 * @returns {StoredRecord}
 */
function playedE4(record, secondsAgo) {
  return {
    ...record,
    value: {
      ...record.value,
      pgn: '1. e4',
      fen: AFTER_E4,
      clock: {
        ...FIVE_PLUS_THREE,
        remainingMs: 303_000,
        movedAt: new Date(NOW - secondsAgo * 1000).toISOString(),
      },
    },
  };
}

/**
 * Signs in with `records`, fakes the browser's clock at NOW, and opens My games.
 *
 * @param {import('@playwright/test').Page} page
 * @param {StoredRecord[]} records
 */
async function openWithClock(page, records) {
  await page.clock.install({ time: NOW });
  await signInAsPlayer(page, { records });
  await answerProfiles(page, { [BOB]: { handle: 'bob.bsky.social', displayName: 'Bob Example' } });
  await page.goto(MY_GAMES);
}

/**
 * The live card against Bob and its two clocks.
 *
 * @param {import('@playwright/test').Page} page
 */
function liveClocks(page) {
  const card = page.getByRole('article', { name: 'Live game 1 of 1 against Bob Example' });
  return {
    card,
    yours: card.locator('[data-clock="yours"]'),
    theirs: card.locator('[data-clock="theirs"]'),
  };
}

// These tests fake the browser's clock with page.clock, so the records can say exactly when each
// move was made and the clocks show exact times. Time still flows until a test skips ahead.
test.describe('My games: live clocks (fake clock)', () => {
  test("after my move, the opponent's clock runs and mine waits", async ({ page }) => {
    // Steps: open My games 30 seconds after I played 1. e4 as White in a 5 min + 3 sec game
    // against Bob, who hasn't replied; then let 10 more seconds pass.
    // Expect: my clock shows 5:03 (5 minutes plus the increment) and stays there; Bob's shows 4:30
    // and is the one running, then 4:20 ten seconds later.
    const invite = invitation('3lbcdefgaaaaa', { opponent: BOB, color: 'white', timed: true });
    await openWithClock(page, [playedE4(invite, 30), acceptance(invite, '3lbcdefgccccc')]);

    const { card, yours, theirs } = liveClocks(page);
    await expect(card).toContainText('Waiting for their move');
    await expect(yours).toHaveText('5:03');
    await expect(theirs).toHaveText('4:30');
    await expect(theirs).toHaveClass(/running/);
    await expect(yours).not.toHaveClass(/running/);

    await page.clock.fastForward('00:10');

    await expect(theirs).toHaveText('4:20');
    await expect(yours).toHaveText('5:03');
  });

  test("after the opponent's move, my clock runs and theirs waits", async ({ page }) => {
    // Steps: open My games 20 seconds after Bob, playing White, answered my invite with 1. e4 in
    // a 5 min + 3 sec game where I play Black; then let 10 more seconds pass.
    // Expect: the card says "Your move"; my clock shows 4:40 and is the one running, then 4:30
    // ten seconds later; Bob's shows 5:03 and stays there.
    const invite = invitation('3lbcdefgaaaaa', { opponent: BOB, color: 'black', timed: true });
    await openWithClock(page, [invite, playedE4(acceptance(invite, '3lbcdefgccccc'), 20)]);

    const { card, yours, theirs } = liveClocks(page);
    await expect(card).toContainText('Your move');
    await expect(yours).toHaveText('4:40');
    await expect(theirs).toHaveText('5:03');
    await expect(yours).toHaveClass(/running/);
    await expect(theirs).not.toHaveClass(/running/);

    await page.clock.fastForward('00:10');

    await expect(yours).toHaveText('4:30');
    await expect(theirs).toHaveText('5:03');
  });

  test('before anyone moves, neither clock runs', async ({ page }) => {
    // Steps: open My games with an accepted 5 min + 3 sec game where I play White and nobody has
    // moved, then let a minute pass.
    // Expect: both clocks show 5:00 and still do a minute later, since White's clock only starts
    // with White's first move.
    const invite = invitation('3lbcdefgaaaaa', { opponent: BOB, color: 'white', timed: true });
    await openWithClock(page, [invite, acceptance(invite, '3lbcdefgccccc')]);

    const { card, yours, theirs } = liveClocks(page);
    await expect(card).toContainText('Your move');
    await expect(yours).toHaveText('5:00');
    await expect(theirs).toHaveText('5:00');

    await page.clock.fastForward('01:00');

    await expect(yours).toHaveText('5:00');
    await expect(theirs).toHaveText('5:00');
  });
});
