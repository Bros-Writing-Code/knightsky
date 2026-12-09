// @ts-check
// The Profile page while signed in: the large picture beside the name and the profile logo at the
// top right (#237), the finished games and their counts, the player's data, and Sign out. The
// player and their server are faked by signedIn.js, and anything else that leaves 127.0.0.1 is
// refused.
import { readFile } from 'node:fs/promises';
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

const PROFILE = '/knightsky/profile.html';

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes added on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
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
  test.beforeEach(async ({ page }) => {
    await signInAsPlayer(page);
  });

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

/** The opponent in every finished game. */
const BOB = 'did:plc:dddddddddddddddddddddddd';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Finished games the player played as White or Black, with the position their moves end in. */
const GAMES = {
  /** Scholar's Mate: the player is White and mates in 4. */
  win: {
    color: 'white',
    result: 'win',
    termination: 'checkmate',
    pgn: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#',
    fen: 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4',
  },
  /** Fool's Mate: the player is White and is mated in 2. */
  loss: {
    color: 'white',
    result: 'loss',
    termination: 'checkmate',
    pgn: '1. f3 e5 2. g4 Qh4#',
    fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
  },
  /** A draw agreed after one move each; the player is Black. */
  draw: {
    color: 'black',
    result: 'draw',
    termination: 'agreement',
    pgn: '1. e4 e5',
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  },
};

/**
 * One of the player's game records against Bob.
 *
 * @param {string} rkey the record key; record keys sort by the time they were made
 * @param {Record<string, unknown>} fields the game's own fields, such as one of GAMES
 * @returns {StoredRecord}
 */
function game(rkey, fields) {
  return {
    uri: `at://${PLAYER}/app.knightsky.game/${rkey}`,
    cid: 'bafyreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy',
    value: {
      $type: 'app.knightsky.game',
      opponent: BOB,
      color: 'white',
      pgn: '',
      fen: START,
      status: 'active',
      ...fields,
      ...('result' in fields ? { status: 'ended' } : {}),
    },
  };
}

/** A win, a loss and a draw, newest first, as the table lists them. */
const FINISHED = [
  game('3lbcdefgccccc', GAMES.win),
  game('3lbcdefgbbbbb', GAMES.loss),
  game('3lbcdefgaaaaa', GAMES.draw),
];

/**
 * Signs in as Zoe Quinn (@ali.bsky.social), whose server holds `records`, with Bob Example as the
 * opponent, and opens the Profile page.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ records?: StoredRecord[], reachable?: boolean }} [server]
 * @returns the fake server
 */
async function openProfile(page, server) {
  const fake = await signInAsPlayer(page, server);
  await answerProfiles(page, {
    [PLAYER]: { handle: 'ali.bsky.social', displayName: 'Zoe Quinn' },
    [BOB]: { handle: 'bob.bsky.social', displayName: 'Bob Example' },
  });
  await page.goto(PROFILE);
  await expect(page.getByRole('heading', { name: 'Zoe Quinn' })).toBeVisible();
  return fake;
}

/**
 * The game counts at the top of the page.
 *
 * @param {import('@playwright/test').Page} page
 */
function counts(page) {
  return {
    total: page.locator('#total'),
    wins: page.locator('#wins'),
    draws: page.locator('#draws'),
    losses: page.locator('#losses'),
  };
}

/**
 * One row of the recent-games table, newest first, and its cells.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} index
 */
function row(page, index) {
  const tr = page.locator('#games tr').nth(index);
  return {
    opponent: tr.locator('th'),
    moves: tr.locator('td').nth(1),
    result: tr.locator('td').nth(2),
    pgn: tr.getByRole('button', { name: 'Export game as PGN' }),
  };
}

test.describe('Profile: finished games', () => {
  test('the counts and the table show the finished games, and not one still in play', async ({
    page,
  }) => {
    // Steps: open the Profile page as a player with a win, a loss and a draw against Bob
    // Example, and one game still in play.
    // Expect: Games 3, Won 1, Drawn 1, Lost 1; the table lists the three finished games newest
    // first with Bob's name, the number of moves (4, 2 and 1) and the result (Won, Lost, Drawn),
    // and the note says "Showing 3 of 3 completed games…".
    await openProfile(page, { records: [game('3lbcdefgddddd', {}), ...FINISHED] });

    const { total, wins, draws, losses } = counts(page);
    await expect(total).toHaveText('3');
    await expect(wins).toHaveText('1');
    await expect(draws).toHaveText('1');
    await expect(losses).toHaveText('1');
    await expect(page.locator('#games tr')).toHaveCount(3);
    for (const [index, moves, result] of [
      [0, '4', 'Won'],
      [1, '2', 'Lost'],
      [2, '1', 'Drawn'],
    ]) {
      const cells = row(page, Number(index));
      await expect(cells.opponent).toHaveText('Bob Example');
      await expect(cells.moves).toHaveText(String(moves));
      await expect(cells.result).toHaveText(String(result));
    }
    await expect(page.locator('#notice')).toContainText('Showing 3 of 3 completed games');
  });

  test('with no finished games, the page says so', async ({ page }) => {
    // Steps: open the Profile page as a player whose only game is still in play.
    // Expect: Games shows 0, the table is empty, and the note says "No completed online games
    // yet."
    await openProfile(page, { records: [game('3lbcdefgaaaaa', {})] });

    await expect(counts(page).total).toHaveText('0');
    await expect(page.locator('#games tr')).toHaveCount(0);
    await expect(page.locator('#notice')).toHaveText('No completed online games yet.');
  });

  test("a game whose moves don't match its position is marked Invalid", async ({ page }) => {
    // Steps: open the Profile page as a player with one finished game whose stored position
    // isn't where its moves lead (a broken or tampered record).
    // Expect: the game still counts, but its Moves cell says "Invalid" and its PGN button is
    // greyed out, so a broken game is never exported.
    await openProfile(page, { records: [game('3lbcdefgaaaaa', { ...GAMES.win, fen: START })] });

    await expect(counts(page).total).toHaveText('1');
    await expect(row(page, 0).moves).toHaveText('Invalid');
    await expect(row(page, 0).pgn).toBeDisabled();
  });
});

test.describe('Profile: downloads and Refresh', () => {
  test("PGN downloads one game with both players' names", async ({ page }) => {
    // Steps: open the Profile page as a player with a won game against Bob Example, then press
    // that game's PGN button.
    // Expect: a file named after the game's record key downloads, naming Zoe Quinn as White and
    // Bob Example as Black, with the result 1-0 and the game's moves.
    await openProfile(page, { records: [FINISHED[0]] });
    await expect(row(page, 0).opponent).toHaveText('Bob Example');

    const download = page.waitForEvent('download');
    await row(page, 0).pgn.click();
    const file = await download;

    expect(file.suggestedFilename()).toBe('knightsky-3lbcdefgccccc.pgn');
    const pgn = await readFile(await file.path(), 'utf8');
    expect(pgn).toContain('[White "Zoe Quinn"]');
    expect(pgn).toContain('[Black "Bob Example"]');
    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn).toContain('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
  });

  test('"Download a copy of your games" saves every game record', async ({ page }) => {
    // Steps: open the Profile page as a player with three finished games and one in play, then
    // press "Download a copy of your games".
    // Expect: knightsky-games.json downloads, holding all four records, including the game still
    // in play, as they are stored on the player's server.
    const records = [game('3lbcdefgddddd', {}), ...FINISHED];
    await openProfile(page, { records });
    const button = page.getByRole('button', { name: 'Download a copy of your games' });
    await expect(button).toBeEnabled();

    const download = page.waitForEvent('download');
    await button.click();
    const file = await download;

    expect(file.suggestedFilename()).toBe('knightsky-games.json');
    const saved = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(saved.map((/** @type {StoredRecord} */ r) => r.uri).sort()).toEqual(
      records.map((r) => r.uri).sort(),
    );
  });

  test('Refresh picks up a game that finished after the page opened', async ({ page }) => {
    // Steps: open the Profile page with one finished game, then add a second one to the
    // player's server and press Refresh.
    // Expect: Games goes from 1 to 2 and the table gets a second row, without reloading the page.
    const server = await openProfile(page, { records: [FINISHED[1]] });
    await expect(counts(page).total).toHaveText('1');

    // Straight into the server's store, without a Jetstream event, so only Refresh can find it.
    server.records.set(FINISHED[0].uri, FINISHED[0]);
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(counts(page).total).toHaveText('2');
    await expect(page.locator('#games tr')).toHaveCount(2);
  });
});

test.describe('Profile: account data, problems and Sign out', () => {
  test('"Your data" names the server and the Knightsky collection', async ({ page }) => {
    // Steps: open the Profile page as a signed-in player.
    // Expect: the "Your data" panel shows the player's server, pds.example.com, and the
    // app.knightsky.game collection.
    await openProfile(page);

    await expect(page.locator('#pds')).toHaveText('pds.example.com');
    await expect(page.locator('#collections')).toHaveText('app.knightsky.game');
  });

  test("when the player's server can't be reached, the page says so", async ({ page }) => {
    // Steps: open the Profile page while the player's server refuses every connection.
    // Expect: the note says "Could not refresh games. Try Refresh again.", and the "Your data"
    // panel says it could not load the repository details, instead of looking empty.
    await openProfile(page, { reachable: false });

    await expect(page.locator('#notice')).toHaveText('Could not refresh games. Try Refresh again.');
    await expect(page.locator('#collections')).toHaveText('Could not load repository details.');
  });

  test('Sign out goes to the sign-in page and stays signed out', async ({ page }) => {
    // Steps: open the Profile page as a signed-in player, press Sign out, then try to open the
    // Profile page again.
    // Expect: Sign out goes to the sign-in form; opening the Profile page again sends the player
    // back to sign in, since they are no longer signed in.
    await openProfile(page);

    await page.getByRole('button', { name: 'Sign out' }).click();

    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.goto(PROFILE);
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('textbox', { name: 'Handle' })).toBeVisible();
  });
});
