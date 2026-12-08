// @ts-check
import { expect, test } from '@playwright/test';
import {
  boardPieces,
  clickMove,
  clickSquare,
  clickSquares,
  dragPiece,
  markedSquares,
  START_PIECES,
} from './board.js';

/** @typedef {import('@playwright/test').Page} Page */

/** `1. f3 e5 2. g4 Qh4#`: the shortest checkmate, so Black wins. */
const FOOLS_MATE = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];

/**
 * @param {Page} page
 * @param {string[]} moves - UCI moves, played in order.
 */
async function playMoves(page, moves) {
  for (const move of moves) {
    await clickMove(page, move);
  }
}

/**
 * @param {Page} page
 * @returns {Promise<{ white: string | null, black: string | null }>}
 */
async function readClocks(page) {
  return {
    white: await page.locator('#white-clock').textContent(),
    black: await page.locator('#black-clock').textContent(),
  };
}

/**
 * The panel shown when a game ends. It is a modal <dialog>, so the page behind it can't be used
 * until it closes.
 *
 * @param {Page} page
 */
function gameOverPanel(page) {
  return page.locator('dialog.game-over');
}

/**
 * Closes the game-over panel with Esc, so the page behind it can be used again.
 *
 * @param {Page} page
 */
async function closeGameOver(page) {
  await page.keyboard.press('Escape');
  await expect(gameOverPanel(page)).toBeHidden();
}

/**
 * The Resign button. Found by id: its label changes to "Confirm resign?" after one click.
 *
 * @param {Page} page
 */
function resignButton(page) {
  return page.locator('#resign');
}

/**
 * Checks that the game has ended: the clocks stop and no piece can move.
 * Close the game-over panel first: while it is open, clicks never reach the board, so the
 * board would look frozen whether it was or not.
 * The clocks show whole seconds, so wait a bit over one second for a change.
 *
 * @param {Page} page
 */
async function expectFrozen(page) {
  const clocks = await readClocks(page);
  const pieces = await boardPieces(page);

  await page.waitForTimeout(1500);
  expect(await readClocks(page)).toEqual(clocks);

  // Selecting a piece of either colour shows no legal squares.
  for (const square of ['e2', 'e7']) {
    await clickSquare(page, square);
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
  }
  expect(await boardPieces(page)).toEqual(pieces);
}

test.beforeEach(async ({ page }) => {
  // Vite serves src/app, so / is the sign-in page; the demo has its own folder.
  await page.goto('/chessground-demo/');
  await expect(page.locator('#status')).toHaveText('White to move');
});

test.describe('local 1v1: board and clocks', () => {
  test('a new game shows the starting position and stopped clocks', async ({ page }) => {
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-white/);
    expect(await boardPieces(page)).toEqual(START_PIECES);

    await page.waitForTimeout(1500);
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
  });

  test('selecting a piece shows its legal squares and dragging plays a move', async ({ page }) => {
    await clickSquare(page, 'g1');
    expect(await markedSquares(page, 'move-dest')).toEqual(['f3', 'h3']);

    await dragPiece(page, 'e2', 'e4');

    await expect(page.locator('#status')).toHaveText('Black to move');
    expect((await boardPieces(page)).e4).toBe('white pawn');
  });

  test('neither side can move out of turn', async ({ page }) => {
    // Black tries to move first; then White moves normally.
    await clickSquares(page, 'e7e5');
    await clickMove(page, 'e2e4');
    expect((await boardPieces(page)).e7).toBe('black pawn');

    // White tries to move twice; then Black moves normally.
    await clickSquares(page, 'd2d4');
    await clickMove(page, 'e7e5');
    const pieces = await boardPieces(page);
    expect(pieces.d2).toBe('white pawn');
    expect(pieces.d4).toBeUndefined();
  });

  test('an illegal move is rejected and the piece snaps back', async ({ page }) => {
    await dragPiece(page, 'e2', 'e5');

    await expect(page.locator('#status')).toHaveText('White to move');
    const pieces = await boardPieces(page);
    expect(pieces.e2).toBe('white pawn');
    expect(pieces.e5).toBeUndefined();
  });

  test("White's first move starts Black's clock only", async ({ page }) => {
    await clickMove(page, 'e2e4');

    await expect(page.locator('#black-clock')).toHaveText('9:59', { timeout: 3000 });
    await expect(page.locator('#white-clock')).toHaveText('10:00');
  });
});

test.describe('local 1v1: special moves', () => {
  test('castling moves the rook too', async ({ page }) => {
    await playMoves(page, ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f1c4', 'f8c5', 'e1g1']);

    await expect
      .poll(async () => {
        const { e1, f1, g1, h1 } = await boardPieces(page);
        return { e1, f1, g1, h1 };
      })
      .toEqual({ e1: undefined, f1: 'white rook', g1: 'white king', h1: undefined });
  });

  test('en passant removes the captured pawn', async ({ page }) => {
    await playMoves(page, ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6']);

    await expect
      .poll(async () => {
        const { d5, d6, e5 } = await boardPieces(page);
        return { d5, d6, e5 };
      })
      .toEqual({ d5: undefined, d6: 'white pawn', e5: undefined });
  });

  test('check is shown in the status line and on the king', async ({ page }) => {
    await playMoves(page, ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7']);

    await expect(page.locator('#status')).toHaveText('Black to move, in check');
    expect(await markedSquares(page, 'check')).toEqual(['e8']);
  });
});

test.describe('local 1v1: game endings', () => {
  test("Fool's Mate ends the game in checkmate and freezes it", async ({ page }) => {
    await playMoves(page, FOOLS_MATE);

    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
    await closeGameOver(page);
    await expectFrozen(page);
  });

  test('threefold repetition is a draw', async ({ page }) => {
    await playMoves(page, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);

    await expect(page.locator('#status')).toHaveText('Draw by threefold repetition.');
  });

  test('New Game resets the board, clocks and status after a game ends', async ({ page }) => {
    await playMoves(page, FOOLS_MATE);
    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
    await closeGameOver(page);

    await page.getByRole('button', { name: 'Start New Game' }).click();

    await expect(page.locator('#status')).toHaveText('White to move');
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
    await clickMove(page, 'e2e4');
  });
});

test.describe('local 1v1: resign', () => {
  test('Resign needs a second click, then the side to move loses and the game freezes', async ({
    page,
  }) => {
    await clickMove(page, 'e2e4');

    // One click only asks: a misclick must not end the game.
    await resignButton(page).click();
    await expect(resignButton(page)).toHaveText('Confirm resign?');
    await expect(page.locator('#status')).toHaveText('Black to move');

    // It is Black's turn, so Black resigns.
    await resignButton(page).click();

    await expect(page.locator('#status')).toHaveText('White wins by resignation.');
    await closeGameOver(page);
    await expectFrozen(page);
  });

  test('an unconfirmed Resign goes back after 3 seconds', async ({ page }) => {
    await clickMove(page, 'e2e4');
    await resignButton(page).click();
    await expect(resignButton(page)).toHaveText('Confirm resign?');

    await expect(resignButton(page)).toHaveText('Resign', { timeout: 5000 });

    // A click now only asks again, so a late second click can't resign.
    await resignButton(page).click();
    await expect(resignButton(page)).toHaveText('Confirm resign?');
    await expect(page.locator('#status')).toHaveText('Black to move');
  });

  test('playing a move cancels an unconfirmed Resign', async ({ page }) => {
    await clickMove(page, 'e2e4');
    await resignButton(page).click();
    await expect(resignButton(page)).toHaveText('Confirm resign?');
    const armedAt = Date.now();

    await clickMove(page, 'e7e5');

    // The button resets on its own after 3 seconds, which would also pass the check below.
    expect(Date.now() - armedAt, 'the move to come before the 3 second reset').toBeLessThan(3000);
    await expect(resignButton(page)).toHaveText('Resign');
    await resignButton(page).click();
    await expect(resignButton(page)).toHaveText('Confirm resign?');
    await expect(page.locator('#status')).toHaveText('White to move');
  });
});

test.describe('local 1v1: game-over panel', () => {
  test('the panel gives the result and the reason', async ({ page }) => {
    await playMoves(page, FOOLS_MATE);

    const panel = gameOverPanel(page);
    await expect(panel.getByRole('heading')).toHaveText('Black wins');
    await expect(panel).toContainText('by checkmate');
  });

  test('the page behind the panel cannot be used', async ({ page }) => {
    await playMoves(page, FOOLS_MATE);
    await expect(gameOverPanel(page)).toBeVisible();

    // A real mouse click on Start New Game lands on the panel's backdrop, not on the button.
    const box = await page.locator('#new-game').boundingBox();
    if (!box) {
      throw new Error('Start New Game is not visible');
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    await expect(gameOverPanel(page)).toBeVisible();
    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
  });

  test('Rematch closes the panel and starts a new game', async ({ page }) => {
    await playMoves(page, FOOLS_MATE);

    await gameOverPanel(page).getByRole('button', { name: 'Rematch' }).click();

    await expect(gameOverPanel(page)).toBeHidden();
    await expect(page.locator('#status')).toHaveText('White to move');
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
    await clickMove(page, 'e2e4');
  });

  test('focus stays in the panel and goes back to Resign when it closes', async ({ page }) => {
    await clickMove(page, 'e2e4');
    await resignButton(page).click();
    await resignButton(page).click();

    const panel = gameOverPanel(page);
    const rematch = panel.getByRole('button', { name: 'Rematch' });
    const copy = panel.getByRole('button', { name: 'Copy PGN' });
    const close = panel.getByRole('button', { name: 'Close' });
    await expect(rematch).toBeFocused();

    // Tab and Shift+Tab wrap around the three buttons instead of leaving the panel.
    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(rematch).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();

    await closeGameOver(page);
    await expect(resignButton(page)).toBeFocused();
  });
});

test.describe('local 1v1: Copy PGN', () => {
  test('Copy PGN copies the tags and the moves', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await playMoves(page, FOOLS_MATE);

    await gameOverPanel(page).getByRole('button', { name: 'Copy PGN' }).click();
    await expect(gameOverPanel(page).getByRole('button', { name: 'Copied!' })).toBeVisible();

    const pgn = await page.evaluate(() => navigator.clipboard.readText());
    // The date is today's, so check its form and leave it out of the comparison.
    expect(pgn).toMatch(/^\[Date "\d{4}\.\d{2}\.\d{2}"\]$/m);
    expect(pgn.replace(/^\[Date ".*"\]$/m, '[Date]')).toBe(
      [
        '[Event "Casual game"]',
        '[Site "KnightSky"]',
        '[Date]',
        '[Round "-"]',
        '[White "White"]',
        '[Black "Black"]',
        '[Result "0-1"]',
        '',
        '1. f3 e5 2. g4 Qh4# 0-1',
      ].join('\n'),
    );
  });
});

/**
 * Plays to a promotion and leaves the picker open: the a-pawn captures its way to b7, then
 * takes the rook on a8.
 *
 * @param {Page} page
 */
async function openPromotionPicker(page) {
  await playMoves(page, ['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'g8f6']);
  await clickSquares(page, 'b7a8');
  await expect(page.getByRole('dialog', { name: 'Promote pawn to' })).toBeVisible();
}

test.describe('local 1v1: promotion', () => {
  test.beforeEach(({ page }) => openPromotionPicker(page));

  test('the picker promotes to the chosen piece', async ({ page }) => {
    // A knight, not a queen, proves the choice is used rather than the default.
    await page.getByRole('button', { name: 'Knight' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('#status')).toHaveText('Black to move');
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white knight');
  });

  for (const [how, cancel] of /** @type {const} */ ([
    [
      'the ✕ button',
      (/** @type {Page} */ page) => page.getByRole('button', { name: 'Cancel' }).click(),
    ],
    ['Esc', (/** @type {Page} */ page) => page.keyboard.press('Escape')],
    // e4 is far from the picker's column, so the click lands on the board around it.
    ['a click elsewhere on the board', (/** @type {Page} */ page) => clickSquare(page, 'e4')],
  ])) {
    test(`cancelling the picker with ${how} takes the move back`, async ({ page }) => {
      await cancel(page);

      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.locator('#status')).toHaveText('White to move');
      // The status never changed, so poll: the board animates the pawn back to b7.
      await expect
        .poll(async () => {
          const { b7, a8 } = await boardPieces(page);
          return { b7, a8 };
        })
        .toEqual({ b7: 'white pawn', a8: 'black rook' });
    });
  }
});

test.describe('local 1v1: promotion picker layout and keys', () => {
  test.beforeEach(({ page }) => openPromotionPicker(page));

  test('the picker drops from the promotion square: queen, knight, rook, bishop, then ✕', async ({
    page,
  }) => {
    const picker = page.getByRole('dialog', { name: 'Promote pawn to' });
    const boxes = [];
    for (const name of ['Queen', 'Knight', 'Rook', 'Bishop', 'Cancel']) {
      const box = await picker.getByRole('button', { name }).boundingBox();
      if (!box) {
        throw new Error(`${name} is not visible`);
      }
      boxes.push(box);
    }
    const board = await page.locator('cg-board').boundingBox();
    if (!board) {
      throw new Error('Board is not visible');
    }

    // Each button's position in whole squares from the board's top-left corner. a8 is that
    // corner with White at the bottom, so the column starts there and opens downward.
    const square = board.width / 8;
    const cells = boxes.map((box) => [
      Math.round((box.x - board.x) / square),
      Math.round((box.y - board.y) / square),
    ]);
    expect(cells).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
    ]);
  });

  test('the arrow keys move along the picker and Enter chooses', async ({ page }) => {
    const picker = page.getByRole('dialog', { name: 'Promote pawn to' });
    await expect(picker.getByRole('button', { name: 'Queen' })).toBeFocused();

    // The column opens downward, so ArrowDown goes forward and focus wraps at both ends.
    await page.keyboard.press('ArrowUp');
    await expect(picker.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker.getByRole('button', { name: 'Queen' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker.getByRole('button', { name: 'Knight' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(picker).toBeHidden();
    await expect(page.locator('#status')).toHaveText('Black to move');
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white knight');
  });
});

test.describe('vs. Stockfish', () => {
  test('the bot replies in time and the board stays usable', async ({ page }) => {
    await page.getByRole('button', { name: 'Bot Easy' }).click();
    await expect(page.locator('#status')).toHaveText('White to move');

    await clickMove(page, 'e2e4');

    // Easy thinks for 300 ms; the rest of the budget covers loading the WASM worker.
    await expect(page.locator('#status')).toHaveText('White to move', { timeout: 5000 });

    // The player can move again after the bot's reply.
    await clickMove(page, 'd2d4');
    await expect.poll(async () => (await boardPieces(page)).d4).toBe('white pawn');
  });

  test('playing Black turns the board and the bot opens as White', async ({ page }) => {
    await page.getByRole('button', { name: 'Bot Easy' }).click();
    await page.getByRole('button', { name: 'Play Black' }).click();

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expect(page.locator('#status')).toHaveText('Black to move', { timeout: 5000 });
    expect(await boardPieces(page)).not.toEqual(START_PIECES);

    // White's pieces belong to the bot; Black's are the player's.
    await clickSquare(page, 'g1');
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
    await clickMove(page, 'e7e5');
  });
});
