// @ts-check
// Online games on the Play page (/play.html?game=<game ID>): moves, rejected records, Resign,
// draws and running out of time. The player is signed in by signedIn.js, and Bob, the opponent,
// is played by the test through the fake server (fakeServer.js, games.js): his records reach the
// page through the fake Jetstream feed, as a real opponent's would. Anything else that leaves
// 127.0.0.1 is refused.
import { expect, test } from '@playwright/test';
import { boardPieces, clickSquares } from './board.js';
import { nextTid } from './fakeServer.js';
import { BOB, BOB_PROFILE, Opponent, REJECT, acceptedGame, atPgn } from './games.js';
import { PLAYER, answerProfiles, signInAsPlayer } from './signedIn.js';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('./games.js').Clock} Clock */
/** @typedef {import('./fakeServer.js').StoredRecord} StoredRecord */

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes added on the page are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * Signs in, stores an accepted game against Bob (with the player's record moved on to `pgn` if
 * given), and opens it on the Play page.
 *
 * @param {Page} page
 * @param {{ color: 'white' | 'black', clock?: Clock, mine?: (r: StoredRecord) => StoredRecord, theirs?: (r: StoredRecord) => StoredRecord }} game
 *   `mine` and `theirs` change the two records before the page opens
 */
async function openGame(page, { color, clock, mine = (r) => r, theirs = (r) => r }) {
  const { invite, acceptance } = acceptedGame({ color, clock });
  const server = await signInAsPlayer(page, { records: [mine(invite), theirs(acceptance)] });
  await answerProfiles(page, { [BOB]: BOB_PROFILE, [PLAYER]: { handle: 'ali.bsky.social' } });
  await page.goto(`/play.html?game=${encodeURIComponent(invite.uri)}`);
  return { server, bob: new Opponent(server, invite.uri, acceptance.uri) };
}

/**
 * The parts of the Play page the tests read.
 *
 * @param {Page} page
 */
function play(page) {
  return {
    status: page.locator('#game-status'),
    moves: page.getByRole('list', { name: 'Game moves' }),
    resign: page.locator('#resign'),
    draw: page.locator('#offer-draw'),
    gameOver: page.locator('dialog.game-over'),
  };
}

test.describe('online play: moves', () => {
  test("my move is saved to my record, and Bob's reply shows on the board", async ({ page }) => {
    // Steps: open an accepted game against Bob where I play White, play 1. e4, then Bob replies
    // 1... e5.
    // Expect: after my move the page waits for Bob, and my record on the server holds "1. e4"
    // and the position after it. After Bob's reply the board shows his pawn on e5, the move list
    // has both moves, and it is my move again.
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status, moves } = play(page);
    await expect(status).toHaveText('Your move.');

    await clickSquares(page, 'e2e4');

    await expect(status).toHaveText('Waiting for the opponent to move.');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        pgn: '1. e4',
        fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
        status: 'active',
      });
    expect(server.writes.map((w) => w.method)).toEqual(['com.atproto.repo.putRecord']);

    bob.play('e7e5');

    await expect(status).toHaveText('Your move.');
    await expect(moves).toContainText('e4');
    await expect(moves).toContainText('e5');
    await expect.poll(async () => (await boardPieces(page)).e5).toBe('black pawn');
  });

  test('as Black, I see Bob open and can answer', async ({ page }) => {
    // Steps: open an accepted game where I play Black and Bob has played 1. e4, then answer
    // 1... c5.
    // Expect: the board is turned to Black's side and shows Bob's pawn on e4, and my record on the
    // server holds "1. e4 c5".
    const { bob } = await openGame(page, {
      color: 'black',
      theirs: (record) => atPgn(record, '1. e4'),
    });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expect.poll(async () => (await boardPieces(page)).e4).toBe('white pawn');

    await clickSquares(page, 'c7c5');

    await expect(status).toHaveText('Waiting for the opponent to move.');
    await expect.poll(() => bob.mine.value.pgn).toBe('1. e4 c5');
  });
});

test.describe('online play: rejected records', () => {
  test("an illegal record from Bob is rejected and the board doesn't change", async ({ page }) => {
    // Steps: after my 1. e4, Bob's record claims 1... e5 but with a position that doesn't match
    // it (a black queen on h4).
    // Expect: the page writes a reject record (badFEN) naming Bob's record, says the opponent's
    // update was rejected, and keeps the board as it was after my move.
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');

    const cheat = bob.update({
      pgn: '1. e4 e5',
      fen: 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    });

    await expect(status).toContainText("The opponent's update was rejected: badFEN.");
    await expect
      .poll(() => server.list(PLAYER, REJECT)[0]?.value)
      .toMatchObject({
        reason: 'badFEN',
        subject: { uri: cheat.uri, cid: cheat.cid },
      });
    expect((await boardPieces(page)).h4).toBeUndefined();
  });

  test('when Bob rejects my move, the board takes it back', async ({ page }) => {
    // Steps: play 1. e4, then Bob's app rejects that version of my record as an illegal move.
    // Expect: the page says my move was rejected, with Bob's message, and the pawn is back on e2.
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');

    server.write(`at://${BOB}/${REJECT}/${nextTid()}`, {
      $type: REJECT,
      subject: { uri: bob.mine.uri, cid: bob.mine.cid },
      reason: 'illegalMove',
      message: 'Not on my board',
    });

    await expect(status).toContainText('Your move was rejected: illegalMove — Not on my board.');
    await expect.poll(async () => (await boardPieces(page)).e2).toBe('white pawn');
    expect((await boardPieces(page)).e4).toBeUndefined();
  });
});

test.describe('online play: the game list', () => {
  test('the game list names Bob and says whose move it is', async ({ page }) => {
    // Steps: open an accepted game against Bob where I play White, then play 1. e4.
    // Expect: the game under "Your online games" is read out as
    // "Bob Example (@bob.bsky.social) · Correspondence · Your move", and "… · Their move" once my
    // move is sent.
    await openGame(page, { color: 'white' });
    const list = page.locator('#online-games-list');

    await expect(
      list.getByRole('button', {
        name: 'Bob Example (@bob.bsky.social) · Correspondence · Your move',
      }),
    ).toBeVisible();
    await clickSquares(page, 'e2e4');
    await expect(
      list.getByRole('button', {
        name: 'Bob Example (@bob.bsky.social) · Correspondence · Their move',
      }),
    ).toBeVisible();
  });
});

test.describe('online play: resign', () => {
  test('Resign needs a second click, then my record says I lost', async ({ page }) => {
    // Steps: in an accepted game where it is my move, click Resign once, then again.
    // Expect: the first click only asks "Confirm resign?"; nothing is written. After the second,
    // my record on the server ends by resignation as a loss, and the game-over panel says
    // "You lost" "by resignation".
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status, resign, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');

    await resign.click();
    await expect(resign).toHaveText('Confirm resign?');
    expect(server.writes).toEqual([]);
    await resign.click();

    await expect(gameOver.getByRole('heading')).toHaveText('You lost');
    await expect(gameOver).toContainText('by resignation');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
  });

  test('when Bob resigns, I win and my record says so too', async ({ page }) => {
    // Steps: after my 1. e4, Bob resigns.
    // Expect: the page says "You won: resignation.", the game-over panel opens, Resign is
    // disabled, and my own record on the server ends by resignation as a win.
    const { bob } = await openGame(page, { color: 'white' });
    const { status, resign, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');

    bob.resign();

    await expect(status).toHaveText('You won: resignation.');
    await expect(gameOver.getByRole('heading')).toHaveText('You won');
    await expect(resign).toBeDisabled();
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        status: 'ended',
        termination: 'resignation',
        result: 'win',
      });
  });
});

test.describe('online play: rematch', () => {
  test('Rematch saves a new invite to Bob, and says its link still has to be sent', async ({
    page,
  }) => {
    // Steps: in an accepted game as White, resign (two clicks), then click Rematch on the
    // game-over panel.
    // Expect: a new invitation to Bob is saved where I play Black. The invite's card says
    // "Rematch with Bob Example" and "Not sent yet", and Copy invite link has the focus (#257).
    const { server } = await openGame(page, { color: 'white' });
    const { status, resign, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');
    await resign.click();
    await resign.click();
    await expect(gameOver.getByRole('heading')).toHaveText('You lost');

    await gameOver.getByRole('button', { name: 'Rematch' }).click();

    const card = page.locator('#online-invite');
    await expect(card).toContainText('Rematch with Bob Example');
    await expect(card).toContainText('Not sent yet');
    await expect(card.getByRole('button', { name: 'Copy invite link' })).toBeFocused();
    await expect(page.locator('#online-message')).toHaveText('');
    await expect
      .poll(() => server.list(PLAYER).filter((r) => r.value.color === 'black'))
      .toHaveLength(1);
    const [rematch] = server.list(PLAYER).filter((r) => r.value.color === 'black');
    expect(rematch.value).toMatchObject({ opponent: BOB, pgn: '', status: 'active' });
  });
});

test.describe("online play: resigning on the other player's turn", () => {
  test('when Bob moves and then resigns before I reply, I win', async ({ page }) => {
    // Steps: after my 1. e4, Bob replies 1... e5, then resigns while it is my move, so his
    // resignation holds a move my record doesn't have yet.
    // Expect: the page says "You won: resignation." and writes no reject record, and my own
    // record ends by resignation as a win, with Bob's last move in it.
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');
    bob.play('e7e5');
    await expect(status).toHaveText('Your move.');

    bob.resign();

    await expect(status).toHaveText('You won: resignation.');
    await expect(gameOver.getByRole('heading')).toHaveText('You won');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'resignation',
        result: 'win',
      });
    expect(server.list(PLAYER, REJECT)).toEqual([]);
  });

  test('when Bob rejects my resignation, the game goes on and I can resign again', async ({
    page,
  }) => {
    // Steps: after my 1. e4, I resign while it is Bob's move. Bob's app rejects my resignation
    // and he plays 1... e5. Then I resign again.
    // Expect: after the rejection the game is in play again: the page shows the rejection, Bob's
    // reply reaches the board and Resign works. My second resignation holds Bob's reply, and the
    // game ends with "You lost".
    const { server, bob } = await openGame(page, { color: 'white' });
    const { status, resign, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');
    await resign.click();
    await resign.click();
    await expect(gameOver.getByRole('heading')).toHaveText('You lost');
    await expect.poll(() => bob.mine.value.status).toBe('ended');
    await page.keyboard.press('Escape');

    server.write(`at://${BOB}/${REJECT}/${nextTid()}`, {
      $type: REJECT,
      subject: { uri: bob.mine.uri, cid: bob.mine.cid },
      reason: 'illegalMove',
      message: 'Not on my board',
    });
    bob.play('e7e5');

    await expect(status).toContainText('Your move was rejected: illegalMove — Not on my board.');
    await expect.poll(async () => (await boardPieces(page)).e5).toBe('black pawn');
    await expect(resign).toBeEnabled();

    await resign.click();
    await resign.click();

    await expect(gameOver.getByRole('heading')).toHaveText('You lost');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
  });
});

test.describe('online play: draws', () => {
  test('my draw offer is saved, and ends the game when Bob accepts', async ({ page }) => {
    // Steps: in an accepted game where it is my move, click Offer draw; then Bob accepts.
    // Expect: my record on the server says drawOffered and the button says "Draw offered" and is
    // disabled. Once Bob accepts, the page says "Draw: agreement." and my record ends as a draw
    // by agreement.
    const { bob } = await openGame(page, { color: 'white' });
    const { status, draw } = play(page);
    await expect(status).toHaveText('Your move.');

    await draw.click();

    await expect(draw).toHaveText('Draw offered');
    await expect(draw).toBeDisabled();
    await expect.poll(() => bob.mine.value.status).toBe('drawOffered');

    bob.acceptDraw();

    await expect(status).toHaveText('Draw: agreement.');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        status: 'ended',
        termination: 'agreement',
        result: 'draw',
      });
  });

  test("Accept draw takes Bob's offer and ends the game drawn", async ({ page }) => {
    // Steps: after my 1. e4, Bob plays 1... e5 and offers a draw with it; I click Accept draw.
    // Expect: the page tells me about the offer and the button says "Accept draw". After the
    // click my record on the server holds "1. e4 e5" and ends as a draw by agreement.
    const { bob } = await openGame(page, { color: 'white' });
    const { status, draw, gameOver } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');

    bob.play('e7e5', { status: 'drawOffered' });

    await expect(status).toContainText(
      'Your opponent offers a draw. Accept it, or move to decline.',
    );
    await expect(draw).toHaveText('Accept draw');
    await draw.click();

    await expect(gameOver.getByRole('heading')).toHaveText('Draw');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'agreement',
        result: 'draw',
      });
  });

  test("moving instead declines Bob's offer", async ({ page }) => {
    // Steps: Bob offers a draw on my move, and I play 1. e4 instead.
    // Expect: the offer message goes away, the button says "Offer draw" again, and my record on
    // the server is an ordinary move, not an end.
    const { bob } = await openGame(page, { color: 'white' });
    const { status, draw } = play(page);
    await expect(status).toHaveText('Your move.');

    bob.offerDraw();
    await expect(draw).toHaveText('Accept draw');
    await clickSquares(page, 'e2e4');

    await expect(status).toHaveText('Waiting for the opponent to move.');
    await expect(draw).toHaveText('Offer draw');
    await expect.poll(() => bob.mine.value).toMatchObject({ pgn: '1. e4', status: 'active' });
  });
});

/** The time the tests with a fake clock start at. */
const NOW = Date.parse('2026-12-01T12:00:00Z');
/** One minute each, no increment. */
const BULLET = { initialMs: 60_000, incrementMs: 0 };

// These tests fake the browser's clock with page.clock, so a game can run out of time at once.
test.describe('online play: running out of time (fake clock)', () => {
  test('when my time runs out, the game ends and my record says I lost on time', async ({
    page,
  }) => {
    // Steps: in a 1+0 game where I play Black, Bob played 1. e4 ten seconds ago; then let a
    // minute pass without moving.
    // Expect: the page ends the game on time: it says "You lost: timeout." and my record on the
    // server ends by timeout as a loss.
    await page.clock.install({ time: NOW });
    const movedAt = new Date(NOW - 10_000).toISOString();
    const { bob } = await openGame(page, {
      color: 'black',
      clock: BULLET,
      theirs: (record) =>
        atPgn(record, '1. e4', { clock: { ...BULLET, remainingMs: 60_000, movedAt } }),
    });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');

    await page.clock.fastForward('01:00');

    await expect(status).toHaveText('You lost: timeout.');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        status: 'ended',
        termination: 'timeout',
        result: 'loss',
      });
  });

  test("when Bob's time runs out, I win on time", async ({ page }) => {
    // Steps: in a 1+0 game where I play White, play 1. e4, then let a minute pass while Bob
    // doesn't answer.
    // Expect: the page says "You won: timeout." and my record on the server ends by timeout as a
    // win, with "1. e4" kept.
    await page.clock.install({ time: NOW });
    const { bob } = await openGame(page, { color: 'white', clock: BULLET });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');

    await page.clock.fastForward('01:05');

    await expect(status).toHaveText('You won: timeout.');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({
        pgn: '1. e4',
        status: 'ended',
        termination: 'timeout',
        result: 'win',
      });
  });
});

// #178: a rejected move must not stop my clock or start Bob's.
test.describe('online play: running out of time after a rejected move (fake clock)', () => {
  test('after Bob rejects my move, my clock runs again and I lose on time', async ({ page }) => {
    // Steps: in a 1+0 game where I play Black, Bob played 1. e4 ten seconds ago. I answer 1...
    // e5 and Bob's app rejects it; then let a minute pass without moving again.
    // Expect: my clock runs again from Bob's move (his doesn't), so the page ends the game on
    // time: it says "You lost: timeout.", my clock shows 0:00, and my record ends by timeout as
    // a loss at the agreed position, without the rejected move.
    await page.clock.install({ time: NOW });
    const movedAt = new Date(NOW - 10_000).toISOString();
    const { server, bob } = await openGame(page, {
      color: 'black',
      clock: BULLET,
      theirs: (record) =>
        atPgn(record, '1. e4', { clock: { ...BULLET, remainingMs: 60_000, movedAt } }),
    });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e7e5');
    await expect(status).toHaveText('Waiting for the opponent to move.');
    server.write(`at://${BOB}/${REJECT}/${nextTid()}`, {
      $type: REJECT,
      subject: { uri: bob.mine.uri, cid: bob.mine.cid },
      reason: 'badClock',
      message: 'movedAt is not between my move and now',
    });
    await expect(status).toContainText('Your move was rejected: badClock');
    await expect(page.locator('#opponent-status')).toHaveText('1:00');

    await page.clock.fastForward('01:00');

    await expect(status).toHaveText(/^You lost: timeout\./);
    await expect(page.locator('#player-status')).toHaveText('0:00');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({ pgn: '1. e4', status: 'ended', termination: 'timeout', result: 'loss' });
  });
});

// A premove at 0:00 (in the 2 s the opponent waits before claiming) could cross Bob's timeout
// claim, and each side would reject the other's record.
test.describe('online play: no moves at 0:00 (fake clock)', () => {
  test('a premove queued for when my clock reads 0:00 is dropped, and I lose on time', async ({
    page,
  }) => {
    // Steps: in a 1+0 game where I play White, play 1. e4 and queue 2. d4 as a premove. Bob
    // answers 1... e5 a second later, but his move only reaches me a minute after it.
    // Expect: my clock reads 0:00 when his move arrives, so the premove is dropped and never
    // saved: the page says "You ran out of time.", then "You lost: timeout.", and my record ends
    // by timeout as a loss at 1. e4 e5.
    await page.clock.install({ time: NOW });
    const { bob } = await openGame(page, { color: 'white', clock: BULLET });
    const { status } = play(page);
    await expect(status).toHaveText('Your move.');
    await clickSquares(page, 'e2e4');
    await expect(status).toHaveText('Waiting for the opponent to move.');
    await clickSquares(page, 'd2d4');
    await expect.poll(async () => (await boardPieces(page)).d4).toBe('white pawn');

    await page.clock.fastForward('01:01');
    bob.play('e7e5', {
      clock: { ...BULLET, remainingMs: 59_000, movedAt: new Date(NOW + 1_000).toISOString() },
    });

    await expect(status).toHaveText('You ran out of time.');
    await expect(page.locator('#player-status')).toHaveText('0:00');
    expect(bob.mine.value.pgn).toBe('1. e4');

    await page.clock.fastForward('00:03');
    await expect(status).toHaveText('You lost: timeout.');
    await expect
      .poll(() => bob.mine.value)
      .toMatchObject({ pgn: '1. e4 e5', termination: 'timeout', result: 'loss' });
  });
});
