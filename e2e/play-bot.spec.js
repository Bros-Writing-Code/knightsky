// @ts-check
// The guest game against the computer (play.html?mode=bot). The sign-in page's guest link opens
// it, so it is where players without an account play. It shares board pieces with the demo but
// has its own wiring in knightsky/play.js and knightsky/botGame.js.
import { expect, test } from '@playwright/test';
import { boardPieces, clickSquare, clickSquares, markedSquares, START_PIECES } from './board.js';

/** @typedef {import('@playwright/test').Page} Page */

/**
 * How long to wait for the computer. The first reply also loads the Stockfish worker, and Max
 * thinks for 2 seconds a move.
 */
const BOT_TIMEOUT = 15_000;

/** The blue of Chessground's `blue` brush, which the hint arrow uses. */
const HINT_ARROW = 'svg.cg-shapes line[stroke="#003088"]';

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
    await page.goto('/');

    await page.getByRole('link', { name: 'Play the computer without signing in' }).click();

    await expect(page).toHaveURL(/\/play\.html\?mode=bot$/);
    await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeVisible();
    await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  });

  test('Start game shows the board, both clocks and whose move it is', async ({ page }) => {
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
    await startGame(page);

    await playAndWaitForReply(page, 'e2e4');
    expect((await listedMoves(page))[0]).toBe('e4');

    // The board takes my next move after the reply.
    await playAndWaitForReply(page, 'd2d4');
    expect((await listedMoves(page))[2]).toBe('d4');
  });

  test('playing Black turns the board and the computer opens as White', async ({ page }) => {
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
