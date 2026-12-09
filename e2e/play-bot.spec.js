// @ts-check
// The guest game against the computer (play.html?mode=bot). The sign-in page's guest link opens
// it, so it is where players without an account play. It shares board pieces with the demo but
// has its own wiring in knightsky/play.js and knightsky/botGame.js.
import { expect, test } from '@playwright/test';
import {
  announcement,
  boardPieces,
  clickSquare,
  clickSquares,
  dragPiece,
  markedSquares,
  START_PIECES,
} from './board.js';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * How long to wait for the computer. The first reply also loads the Stockfish worker, and Max
 * thinks for 2 seconds a move.
 */
const BOT_TIMEOUT = 15_000;

/** The blue of Chessground's `blue` brush, which the hint arrow uses. */
const HINT_ARROW = 'svg.cg-shapes line[stroke="#003088"]';

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server, so a test can't pass or fail on a real server.
  // Routes added later in a test are checked first, so a test can still answer one itself.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * Opens the page and starts a game with the given settings.
 *
 * @param {Page} page
 * @param {{ level?: string, color?: 'white' | 'black', time?: string }} [settings]
 *   Values of the Difficulty, Your color and Time control selects. Left out, the page's default.
 */
async function startGame(page, { level, color, time } = {}) {
  await page.goto('/play.html?mode=bot');
  await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  if (level) {
    await page.locator('#bot-level').selectOption(level);
  }
  if (color) {
    await page.locator('#bot-color').selectOption(color);
  }
  if (time) {
    await page.locator('#bot-time').selectOption(time);
  }
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeHidden();
}

/**
 * The moves in the move list, in SAN, e.g. ["e4", "e5"]. Each row is the move number, White's
 * move, and Black's move (empty until it is played).
 *
 * @param {Page} page
 * @returns {Promise<string[]>}
 */
async function listedMoves(page) {
  const cells = page.locator('#move-list li span:nth-child(2), #move-list li span:nth-child(3)');
  return (await cells.allTextContents()).filter(Boolean);
}

/**
 * Waits until the move list has `count` moves. Use it rather than the status line to wait for
 * the computer: against Easy, "Computer is thinking…" can come and go between two checks.
 *
 * @param {Page} page
 * @param {number} count
 */
async function expectMoveCount(page, count) {
  await expect
    .poll(async () => (await listedMoves(page)).length, { timeout: BOT_TIMEOUT })
    .toBe(count);
}

/**
 * Plays my move, then waits for the computer's reply.
 *
 * @param {Page} page
 * @param {string} uci - e.g. "e2e4"
 */
async function playAndWaitForReply(page, uci) {
  const before = (await listedMoves(page)).length;
  await clickSquares(page, uci);
  await expectMoveCount(page, before + 2);
  await expect(page.locator('#game-status')).toHaveText('Your move');
}

/**
 * Queues a premove while the computer thinks, and waits until the page has taken it.
 *
 * Chessground hands a premove to the page a moment later (setTimeout), like a normal move. Until
 * then the page's queue doesn't have it, so a key press or another premove in that gap acts on
 * the queue without it. The queue shows its moves on the board, so wait for the piece to arrive.
 *
 * @param {Page} page
 * @param {string} uci - e.g. "a2a3"
 */
async function queuePremove(page, uci) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const piece = (await boardPieces(page))[from];
  await clickSquares(page, uci);
  await expect
    .poll(async () => {
      const pieces = await boardPieces(page);
      return { [from]: pieces[from], [to]: pieces[to] };
    })
    .toEqual({ [from]: undefined, [to]: piece });
}

/**
 * The coordinates drawn on the board, top to bottom and left to right.
 *
 * @param {Page} page
 * @returns {Promise<{ ranks: string, files: string }>} e.g. { ranks: "87654321", files: "abcdefgh" }
 */
async function coordinates(page) {
  return {
    ranks: (await page.locator('.board-coordinates .rank').allTextContents()).join(''),
    files: (await page.locator('.board-coordinates .file').allTextContents()).join(''),
  };
}

/**
 * The game-over panel, shared with the demo.
 *
 * @param {Page} page
 */
function gameOverPanel(page) {
  return page.locator('dialog.game-over');
}

/**
 * Resigns with the two clicks Resign needs.
 *
 * @param {Page} page
 */
async function resign(page) {
  const button = page.locator('#resign');
  await button.click();
  await expect(button).toHaveText('Confirm resign?');
  await button.click();
}

test.describe('guest game: starting', () => {
  test('the guest link on the sign-in page opens the computer game setup', async ({ page }) => {
    // Steps: open the sign-in page and press "Play the computer without signing in".
    // Expect: the Play page opens in computer mode (play.html?mode=bot) with the "Play the
    // computer" settings and "Choose settings to start."
    await page.goto('/');

    await page.getByRole('link', { name: 'Play the computer without signing in' }).click();

    await expect(page).toHaveURL(/\/play\.html\?mode=bot$/);
    await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeVisible();
    await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  });

  test('Start game shows the board, both clocks and whose move it is', async ({ page }) => {
    // Steps: choose 3+2 in the settings and press Start game.
    // Expect: the settings close, the board shows the starting position with White at the bottom,
    // both clocks show 3:00, the cards say "Computer · 3+2 Blitz" and "Easy · Black", and the
    // status says "Your move".
    await startGame(page, { time: '3+2' });

    await expect(page.locator('#game-status')).toHaveText('Your move');
    await expect(page.locator('#player-status')).toHaveText('3:00');
    await expect(page.locator('#opponent-status')).toHaveText('3:00');
    await expect(page.locator('#game-format')).toHaveText('Computer · 3+2 Blitz');
    await expect(page.locator('#opponent-detail')).toHaveText('Easy · Black');
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-white/);
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
  });

  test('the computer replies to each move and the move list follows', async ({ page }) => {
    // Steps: start a game against Easy, play 1. e4 and wait for the reply, then play 2. d4 and wait
    // again.
    // Expect: the computer answers each move, the move list fills in (e4, the reply, d4, the
    // reply), and the board takes my next move after each reply.
    await startGame(page);

    await playAndWaitForReply(page, 'e2e4');
    expect((await listedMoves(page))[0]).toBe('e4');

    // The board takes my next move after the reply.
    await playAndWaitForReply(page, 'd2d4');
    expect((await listedMoves(page))[2]).toBe('d4');
  });

  test('playing Black turns the board and the computer opens as White', async ({ page }) => {
    // Steps: choose Black and start, then pick up my g8 knight, then White's e1 king.
    // Expect: the board turns with Black at the bottom, the computer plays White's first move by
    // itself, the cards say "Black" and "Easy · White", my knight shows f6 and h6, and the
    // computer's king shows no moves.
    await startGame(page, { color: 'black' });

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expectMoveCount(page, 1);
    await expect(page.locator('#game-status')).toHaveText('Your move');
    await expect(page.locator('#player-detail')).toHaveText('Black');
    await expect(page.locator('#opponent-detail')).toHaveText('Easy · White');

    // My knight shows its moves, so selecting works; White's king, the computer's, shows none.
    await clickSquare(page, 'g8');
    expect(await markedSquares(page, 'move-dest')).toEqual(['f6', 'h6']);
    await clickSquare(page, 'e1');
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
  });
});

test.describe('guest game: ending', () => {
  test('Resign needs a second click, then the panel shows the result', async ({ page }) => {
    // Steps: start, play 1. e4 and wait for the reply, then press Resign once, then again.
    // Expect: the first click only asks "Confirm resign?" and it is still my move; the second ends
    // the game with "Black wins by resignation.", and the game-over panel says "Black wins" / "by
    // resignation".
    await startGame(page);
    await playAndWaitForReply(page, 'e2e4');

    await page.locator('#resign').click();
    await expect(page.locator('#resign')).toHaveText('Confirm resign?');
    await expect(page.locator('#game-status')).toHaveText('Your move');
    await page.locator('#resign').click();

    await expect(page.locator('#game-status')).toHaveText('Black wins by resignation.');
    await expect(gameOverPanel(page).getByRole('heading')).toHaveText('Black wins');
    await expect(gameOverPanel(page)).toContainText('by resignation');
  });

  test('Rematch starts a new game with the colours swapped', async ({ page }) => {
    // Steps: start as White, resign at once, then press Rematch.
    // Expect: the panel closes and a new game starts with me as Black: the board turns, the
    // computer plays White's first move, and it is my move.
    await startGame(page);
    await resign(page);

    await gameOverPanel(page).getByRole('button', { name: 'Rematch' }).click();

    await expect(gameOverPanel(page)).toBeHidden();
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expect(page.locator('#player-detail')).toHaveText('Black');
    // Now White, the computer opens.
    await expectMoveCount(page, 1);
    await expect(page.locator('#game-status')).toHaveText('Your move');
  });

  test('New game during a game needs a second click and skips the panel', async ({ page }) => {
    // Steps: start, play 1. e4, then press New game once, then again.
    // Expect: the first click only asks "End game?" and the game goes on; the second goes straight
    // back to the settings ("Choose settings to start.") with no game-over panel, since I chose to
    // leave.
    await startGame(page);
    await playAndWaitForReply(page, 'e2e4');
    const newGame = page.getByRole('button', { name: /^(New game|End game\?)$/ });

    await newGame.click();
    await expect(newGame).toHaveText('End game?');
    await expect(page.locator('#game-status')).toHaveText('Your move');
    await newGame.click();

    // The panel would open in the same click, so checking straight away is enough.
    await expect(gameOverPanel(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeVisible();
    await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  });

  test('New game after the game ended takes one click', async ({ page }) => {
    // Steps: start, resign, close the game-over panel with Esc, then press New game once.
    // Expect: one click is enough to get back to the settings, because there is no game left to
    // lose.
    await startGame(page);
    await resign(page);
    await page.keyboard.press('Escape');
    await expect(gameOverPanel(page)).toBeHidden();

    await page.getByRole('button', { name: 'New game' }).click();

    await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeVisible();
  });
});

test.describe('guest game: help during the game', () => {
  test('Undo takes back my move and the reply', async ({ page }) => {
    // Steps: start, look at Undo, play 1. e4 and wait for the reply, then press Undo.
    // Expect: Undo is greyed out before any move; after pressing it, my move and the reply are
    // gone, the move list says "No moves yet.", the board is back at the start, it is my move, and
    // Undo is greyed out again.
    await startGame(page);
    const undo = page.getByRole('button', { name: 'Undo' });
    await expect(undo).toBeDisabled();
    await playAndWaitForReply(page, 'e2e4');

    await undo.click();

    await expectMoveCount(page, 0);
    await expect(page.locator('#moves-empty')).toBeVisible();
    await expect(page.locator('#game-status')).toHaveText('Your move');
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
    // Back at the start, there is nothing left to undo.
    await expect(undo).toBeDisabled();
  });

  test('Hint draws an arrow, counts it, and the arrow goes after my move', async ({ page }) => {
    // Steps: start, press Hint, then play 1. a3.
    // Expect: a blue arrow shows the suggested move and the button reads "Hint (1 used)"; after my
    // move the arrow goes away.
    await startGame(page);
    const hint = page.locator('#hint');
    await expect(hint).toHaveText('Hint');

    await hint.click();

    await expect(page.locator(HINT_ARROW)).toHaveCount(1, { timeout: BOT_TIMEOUT });
    await expect(hint).toHaveText('Hint (1 used)');

    await clickSquares(page, 'a2a3');
    await expect(page.locator(HINT_ARROW)).toHaveCount(0);
  });
});

test.describe('guest game: premoves', () => {
  // Max thinks for 2 seconds a move, which leaves time to queue moves while it does.
  test.setTimeout(60_000);

  test('queued premoves play in order after each reply', async ({ page }) => {
    // Steps: start against Max, play 1. e4, and while it thinks, queue a3 and then a4 as premoves.
    // Expect: each premove plays by itself right after the computer's next reply, so the moves go
    // e4, (reply), a3, (reply), a4.
    await startGame(page, { level: 'max' });
    await clickSquares(page, 'e2e4');
    await expect(page.locator('#game-status')).toHaveText('Computer is thinking…');

    // a3 then a4: with d2 and f2 still home, Black can't check in two moves, and only ...a5-a4
    // could block a4, so both stay legal whatever the computer plays.
    await queuePremove(page, 'a2a3');
    await queuePremove(page, 'a3a4');

    // At least 5: the computer may already have answered a4 by the time this looks.
    await expect
      .poll(async () => (await listedMoves(page)).length, { timeout: BOT_TIMEOUT })
      .toBeGreaterThanOrEqual(5);
    const moves = await listedMoves(page);
    expect([moves[0], moves[2], moves[4]]).toEqual(['e4', 'a3', 'a4']);
  });

  test('Esc drops the queued premoves', async ({ page }) => {
    // Steps: start against Max, play 1. e4, queue a3 as a premove while it thinks, then press Esc.
    // Expect: the pawn goes straight back to a2, and after the computer replies a3 is not played:
    // the move list has only the two moves and it is my move.
    await startGame(page, { level: 'max' });
    await clickSquares(page, 'e2e4');
    await expect(page.locator('#game-status')).toHaveText('Computer is thinking…');
    await queuePremove(page, 'a2a3');

    await page.keyboard.press('Escape');

    // The board goes back to the real position at once, before the computer replies.
    await expect.poll(async () => (await boardPieces(page)).a2).toBe('white pawn');

    await expectMoveCount(page, 2);
    await expect(page.locator('#game-status')).toHaveText('Your move');
    // A premove still queued would play at once after the reply, so give it a moment.
    await page.waitForTimeout(500);
    expect(await listedMoves(page)).toHaveLength(2);
    expect((await boardPieces(page)).a2).toBe('white pawn');
  });
});

test.describe('guest game: moving and clocks', () => {
  test('a piece shows its moves, a drag plays it, and an illegal drop goes back', async ({
    page,
  }) => {
    // Steps: start a game, pick up the g1 knight, then drag the e2 pawn to e5 (not a legal
    // move), then drag it to e4.
    // Expect: the knight's two squares, f3 and h3, are marked; the pawn dropped on e5 goes back
    // to e2 and nothing is played; the drag to e4 plays the move and the computer replies.
    await startGame(page);

    await clickSquare(page, 'g1');
    expect(await markedSquares(page, 'move-dest')).toEqual(['f3', 'h3']);

    await dragPiece(page, 'e2', 'e5');
    await expect.poll(async () => (await boardPieces(page)).e2).toBe('white pawn');
    expect(await listedMoves(page)).toEqual([]);

    await dragPiece(page, 'e2', 'e4');
    await expectMoveCount(page, 2);
    expect((await listedMoves(page))[0]).toBe('e4');
  });

  test("my move adds the increment to my clock and starts the computer's", async ({ page }) => {
    // Steps: start a 3+2 game against Max (it thinks for 2 seconds), and play 1. e4.
    // Expect: while the computer thinks, my clock shows 3:02 (3 minutes plus the 2-second
    // increment for my move) and stays there, and the computer's clock counts down below 3:00.
    await startGame(page, { level: 'max', time: '3+2' });

    await clickSquares(page, 'e2e4');

    await expect(page.locator('#game-status')).toHaveText('Computer is thinking…');
    await expect(page.locator('#player-status')).toHaveText('3:02');
    await expect(page.locator('#opponent-status')).toHaveText('2:59', { timeout: 3000 });
    await expect(page.locator('#player-status')).toHaveText('3:02');
  });

  test('No clock hides both clocks', async ({ page }) => {
    // Steps: choose "No clock" as the time control, start, and play 1. e4.
    // Expect: neither player's card shows a time, before or after the move.
    await startGame(page, { time: 'none' });
    await expect(page.locator('#player-status')).toHaveText('');
    await expect(page.locator('#opponent-status')).toHaveText('');

    await playAndWaitForReply(page, 'e2e4');

    await expect(page.locator('#player-status')).toHaveText('');
    await expect(page.locator('#opponent-status')).toHaveText('');
  });
});

/**
 * A clock's time in seconds, read from the page: "9:58" is 598.
 *
 * @param {Page} page
 * @param {'#player-status' | '#opponent-status'} clock my clock or the computer's
 */
async function clockSeconds(page, clock) {
  const [minutes, seconds] = ((await page.locator(clock).textContent()) ?? '')
    .split(':')
    .map(Number);
  return minutes * 60 + seconds;
}

// These tests fake the browser's clock with page.clock, so a minute passes in an instant instead
// of being waited for. Time still flows normally until a test skips ahead. The computer runs in a
// worker, which keeps real time, so each test waits for its reply before skipping ahead.
test.describe('guest game: time passing (fake clock)', () => {
  test('running out of time loses the game and freezes the board', async ({ page }) => {
    // Steps: start a 1+0 game, play 1. e4 and wait for the computer's reply, then let a minute
    // and a second pass without moving.
    // Expect: my clock shows 0:00 and the computer's hasn't moved; the status says "Black wins on
    // time.", the game-over panel says "on time", Resign is greyed out, and after closing the
    // panel my pieces can't be picked up.
    await page.clock.install();
    await startGame(page, { time: '1+0' });
    await playAndWaitForReply(page, 'e2e4');
    const computerClock = (await page.locator('#opponent-status').textContent()) ?? '';

    await page.clock.fastForward('01:01');

    await expect(page.locator('#game-status')).toHaveText('Black wins on time.');
    await expect(page.locator('#player-status')).toHaveText('0:00');
    await expect(page.locator('#opponent-status')).toHaveText(computerClock);
    await expect(gameOverPanel(page)).toContainText('on time');
    await expect(page.locator('#resign')).toBeDisabled();

    await page.keyboard.press('Escape');
    await expect(gameOverPanel(page)).toBeHidden();
    await clickSquare(page, 'd2');
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
  });

  test('time keeps running while I am away from the page', async ({ page }) => {
    // Steps: start a 10+0 game, play 1. e4 and wait for the computer's reply, then let 30 seconds
    // pass without touching the page, as if the tab were in the background.
    // Expect: about 30 seconds are gone from my clock (30 or 31, as the clock rounds up), and the
    // computer's clock hasn't changed, since it's my move.
    // A real background tab also slows the page's timers; that part stays a hand check, but the
    // clock works from the time of day, not from counting its timers, so the result is the same.
    await page.clock.install();
    await startGame(page, { time: '10+0' });
    await playAndWaitForReply(page, 'e2e4');
    const mine = await clockSeconds(page, '#player-status');
    const computer = await clockSeconds(page, '#opponent-status');

    await page.clock.fastForward('00:30');

    await expect.poll(() => clockSeconds(page, '#player-status')).toBeLessThanOrEqual(mine - 30);
    expect(await clockSeconds(page, '#player-status')).toBeGreaterThanOrEqual(mine - 31);
    expect(await clockSeconds(page, '#opponent-status')).toBe(computer);
  });
});

test.describe('guest game: settings', () => {
  test('Custom Elo shows a slider, names the strength, and is remembered with the time control', async ({
    page,
  }) => {
    // Steps: open the setup panel, choose Custom Elo, move the slider to 2400, pick 5+0, and
    // start. Then reload the page.
    // Expect: the slider only appears once Custom Elo is chosen and shows ≈2400; in the game the
    // computer's card says "Stockfish ≈2400"; after the reload the slider is still at 2400 and
    // the time control is still 5+0.
    await page.goto('/play.html?mode=bot');
    const slider = page.locator('#bot-elo');
    await expect(slider).toBeHidden();

    await page.locator('#bot-level').selectOption('elo');
    await expect(slider).toBeVisible();
    await slider.fill('2400');
    await expect(page.locator('#bot-elo-value')).toHaveText('2400');
    await page.locator('#bot-time').selectOption('5+0');
    await page.getByRole('button', { name: 'Start game' }).click();

    await expect(page.locator('#opponent-detail')).toHaveText('Stockfish ≈2400 · Black');

    await page.reload();

    await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
    await expect(slider).toHaveValue('2400');
    await expect(page.locator('#bot-time')).toHaveValue('5+0');
  });
});

test.describe('guest game: board display', () => {
  test('the coordinates and the board turn together when flipping', async ({ page }) => {
    // Steps: start a game as White, press F, then press the Flip board button.
    // Expect: with White at the bottom, ranks read 8 to 1 down the left edge and files a to h
    // along the bottom. F turns the board so Black is at the bottom, the labels turn with it
    // (1 to 8, h to a), and screen readers hear "Board flipped, Black at the bottom". The button
    // turns it back.
    await startGame(page);
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-white/);
    expect(await coordinates(page)).toEqual({ ranks: '87654321', files: 'abcdefgh' });

    await page.keyboard.press('f');

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expect.poll(() => coordinates(page)).toEqual({ ranks: '12345678', files: 'hgfedcba' });
    await expect(announcement(page)).toHaveText('Board flipped, Black at the bottom');

    await page.getByRole('button', { name: 'Flip board' }).click();

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-white/);
    await expect.poll(() => coordinates(page)).toEqual({ ranks: '87654321', files: 'abcdefgh' });
  });

  test('holding F flips once, and Alt+F does not flip', async ({ page }) => {
    // Steps: start a game, hold F down (the key repeats), let go, then press Alt+F.
    // Expect: holding F turns the board once, not back and forth; Alt+F leaves it alone, so the
    // shortcut doesn't fire with the browser's or the system's own key combinations.
    await startGame(page);

    await page.keyboard.down('f');
    await page.keyboard.down('f'); // a key held down repeats: Playwright marks these as repeats
    await page.keyboard.down('f');
    await page.keyboard.up('f');

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);

    await page.keyboard.press('Alt+f');
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
  });

  test('the opening name appears after the first move', async ({ page }) => {
    // Steps: start a game against Max and play 1. e4.
    // Expect: before any move there is no opening line; after 1. e4 the top of the moves card
    // shows "Opening · King's Pawn Game" (checked while the computer still thinks, so its reply
    // can't change it).
    await startGame(page, { level: 'max' });
    await expect(page.locator('#game-opening')).toBeHidden();

    await clickSquares(page, 'e2e4');

    await expect(page.locator('#game-opening')).toHaveText("Opening · King's Pawn Game");
    await expect(page.locator('#game-opening')).toHaveAttribute('title', 'ECO code B00');
  });
});

test.describe('guest game: game-over panel', () => {
  test('Copy PGN names me and the computer', async ({ page, context }) => {
    // Steps: start a game against Easy, resign straight away, and press Copy PGN in the panel.
    // Expect: the panel opens with focus on Rematch, and the copied PGN has the seven standard
    // tags with White "You", Black "Computer (Easy)" and the result 0-1, then the result again
    // (no moves were played).
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await startGame(page);
    await resign(page);
    await expect(gameOverPanel(page).getByRole('button', { name: 'Rematch' })).toBeFocused();

    await gameOverPanel(page).getByRole('button', { name: 'Copy PGN' }).click();
    await expect(gameOverPanel(page).getByRole('button', { name: 'Copied!' })).toBeVisible();

    const pgn = await page.evaluate(() => navigator.clipboard.readText());
    expect(pgn.replace(/^\[Date ".*"\]$/m, '[Date]')).toBe(
      [
        '[Event "Casual game"]',
        '[Site "KnightSky"]',
        '[Date]',
        '[Round "-"]',
        '[White "You"]',
        '[Black "Computer (Easy)"]',
        '[Result "0-1"]',
        '',
        '0-1',
      ].join('\n'),
    );
  });
});

test.describe('guest game: while the computer thinks', () => {
  // Max thinks for 2 seconds a move, which leaves time to act while it does.
  test.setTimeout(60_000);

  test('resigning while the computer thinks keeps its reply off the board', async ({ page }) => {
    // Steps: start a game against Max, play 1. e4, and resign (two clicks) while it thinks.
    // Expect: the game ends with "Black wins by resignation.", and even after the computer would
    // have answered, only my move is in the move list and on the board.
    await startGame(page, { level: 'max' });
    await clickSquares(page, 'e2e4');
    await expect(page.locator('#game-status')).toHaveText('Computer is thinking…');

    await resign(page);

    await expect(page.locator('#game-status')).toHaveText('Black wins by resignation.');
    // Longer than Max's 2-second think, so a reply that wasn't dropped would be here by now.
    await page.waitForTimeout(3000);
    expect(await listedMoves(page)).toEqual(['e4']);
  });

  test('a new game started while the computer thinks starts from the beginning', async ({
    page,
  }) => {
    // Steps: start a game against Max, play 1. e4, press New game twice while it thinks, then
    // press Start game.
    // Expect: the new game shows the starting position with no moves, and the old game's reply
    // never appears in it, even after the computer would have answered.
    await startGame(page, { level: 'max' });
    await clickSquares(page, 'e2e4');
    await expect(page.locator('#game-status')).toHaveText('Computer is thinking…');
    const newGame = page.getByRole('button', { name: /^(New game|End game\?)$/ });

    await newGame.click();
    await newGame.click();
    await page.getByRole('button', { name: 'Start game' }).click();

    await expect(page.locator('#game-status')).toHaveText('Your move');
    // Longer than Max's 2-second think, so a reply that wasn't dropped would be here by now.
    await page.waitForTimeout(3000);
    expect(await listedMoves(page)).toEqual([]);
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
  });
});

test.describe('guest game: screen reader', () => {
  test('Resign and Hint are read out', async ({ page }) => {
    // Steps: start a game, press Resign once, then press Hint.
    // Expect: screen readers hear "Confirm resign? Press again to resign." after the first click,
    // and then the hint in words, such as "Hint: knight to f3", while the page itself only shows
    // the arrow.
    await startGame(page);

    await page.locator('#resign').click();
    await expect(announcement(page)).toHaveText('Confirm resign? Press again to resign.');

    await page.locator('#hint').click();
    await expect(announcement(page)).toHaveText(
      /^Hint: (pawn|knight|bishop|rook|queen|king) to [a-h][1-8]$/,
      { timeout: BOT_TIMEOUT },
    );
  });
});
