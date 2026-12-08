// @ts-check
import { expect, test } from '@playwright/test';
import {
  announcement,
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

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server, so a test can't pass or fail on a real server.
  // Routes added later in a test are checked first, so a test can still answer one itself.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

test.beforeEach(async ({ page }) => {
  // Vite serves src/app, so / is the sign-in page; the demo has its own folder.
  await page.goto('/chessground-demo/');
  await expect(page.locator('#status')).toHaveText('White to move');
});

test.describe('local 1v1: board and clocks', () => {
  test('a new game shows the starting position and stopped clocks', async ({ page }) => {
    // Steps: open the demo and wait a second and a half without moving.
    // Expect: every piece is on its starting square with White at the bottom, and both clocks still
    // show 10:00, because no clock runs before White's first move.
    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-white/);
    expect(await boardPieces(page)).toEqual(START_PIECES);

    await page.waitForTimeout(1500);
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
  });

  test('selecting a piece shows its legal squares and dragging plays a move', async ({ page }) => {
    // Steps: pick up the g1 knight, then drag the e2 pawn to e4.
    // Expect: the knight's two legal squares, f3 and h3, are marked, and the drag plays 1. e4, so
    // the pawn is on e4 and it is Black's move.
    await clickSquare(page, 'g1');
    expect(await markedSquares(page, 'move-dest')).toEqual(['f3', 'h3']);

    await dragPiece(page, 'e2', 'e4');

    await expect(page.locator('#status')).toHaveText('Black to move');
    expect((await boardPieces(page)).e4).toBe('white pawn');
  });

  test('neither side can move out of turn', async ({ page }) => {
    // Steps: try to move a black pawn before White has moved, then play 1. e4; then try a second
    // white move, d2-d4, and play 1... e5.
    // Expect: neither out-of-turn move happens: the black e-pawn stays on e7 until Black's turn,
    // and White's d-pawn stays on d2.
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
    // Steps: drag the e2 pawn three squares, to e5.
    // Expect: the pawn goes back to e2, nothing is played, and it is still White's move.
    await dragPiece(page, 'e2', 'e5');

    await expect(page.locator('#status')).toHaveText('White to move');
    const pieces = await boardPieces(page);
    expect(pieces.e2).toBe('white pawn');
    expect(pieces.e5).toBeUndefined();
  });

  test("White's first move starts Black's clock only", async ({ page }) => {
    // Steps: play 1. e4 and wait about a second.
    // Expect: Black's clock starts counting down (9:59), while White's stays at 10:00.
    await clickMove(page, 'e2e4');

    await expect(page.locator('#black-clock')).toHaveText('9:59', { timeout: 3000 });
    await expect(page.locator('#white-clock')).toHaveText('10:00');
  });
});

test.describe('local 1v1: special moves', () => {
  test('castling moves the rook too', async ({ page }) => {
    // Steps: play 1. e4 e5 2. Nf3 Nf6 3. Bc4 Bc5 4. O-O, castling by moving the king two squares.
    // Expect: the king lands on g1 and the rook jumps from h1 to f1, so the board shows a real
    // castle, not just a king move.
    await playMoves(page, ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f1c4', 'f8c5', 'e1g1']);

    await expect
      .poll(async () => {
        const { e1, f1, g1, h1 } = await boardPieces(page);
        return { e1, f1, g1, h1 };
      })
      .toEqual({ e1: undefined, f1: 'white rook', g1: 'white king', h1: undefined });
  });

  test('en passant removes the captured pawn', async ({ page }) => {
    // Steps: play 1. e4 a6 2. e5 d5 3. exd6, taking the d-pawn en passant.
    // Expect: the white pawn lands on d6 and the black pawn on d5 disappears, even though the
    // capturing pawn never landed on its square.
    await playMoves(page, ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6']);

    await expect
      .poll(async () => {
        const { d5, d6, e5 } = await boardPieces(page);
        return { d5, d6, e5 };
      })
      .toEqual({ d5: undefined, d6: 'white pawn', e5: undefined });
  });

  test('check is shown in the status line and on the king', async ({ page }) => {
    // Steps: play 1. e4 e5 2. Qh5 Nc6 3. Qxf7+.
    // Expect: the status line says "Black to move, in check" and Black's king square, e8, is
    // highlighted.
    await playMoves(page, ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7']);

    await expect(page.locator('#status')).toHaveText('Black to move, in check');
    expect(await markedSquares(page, 'check')).toEqual(['e8']);
  });
});

test.describe('local 1v1: game endings', () => {
  test("Fool's Mate ends the game in checkmate and freezes it", async ({ page }) => {
    // Steps: play Fool's Mate, 1. f3 e5 2. g4 Qh4#, then close the game-over panel.
    // Expect: the status line says "Checkmate. Black wins.", the clocks stop, and no piece of
    // either colour can be picked up.
    await playMoves(page, FOOLS_MATE);

    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
    await closeGameOver(page);
    await expectFrozen(page);
  });

  test('threefold repetition is a draw', async ({ page }) => {
    // Steps: both sides move a knight out and back twice: 1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1
    // Ng8.
    // Expect: the starting position has now come up three times, so the status line says "Draw by
    // threefold repetition."
    await playMoves(page, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);

    await expect(page.locator('#status')).toHaveText('Draw by threefold repetition.');
  });

  test('New Game resets the board, clocks and status after a game ends', async ({ page }) => {
    // Steps: play Fool's Mate, close the game-over panel, press Start New Game, then play 1. e4.
    // Expect: the board, the clocks (10:00) and the status line ("White to move") go back to the
    // start, and the new game takes moves.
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
    // Steps: play 1. e4, press Resign once, then press it again.
    // Expect: the first click only asks "Confirm resign?" and the game goes on; the second makes
    // Black, the side to move, lose: "White wins by resignation.", the clocks stop, and no piece
    // can be picked up.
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
    // Steps: play 1. e4, press Resign once, wait for the button to go back, then press it once
    // more.
    // Expect: after 3 seconds the button reads "Resign" again, so a late click only asks again
    // instead of resigning, and the game goes on.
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
    // Steps: play 1. e4, press Resign once, then play 1... e5 within the 3 seconds, then press
    // Resign once more.
    // Expect: the move puts the button back to "Resign", so the next click asks again instead of
    // resigning.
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
    // Steps: play Fool's Mate.
    // Expect: the game-over panel opens with "Black wins" as its heading and "by checkmate" below
    // it.
    await playMoves(page, FOOLS_MATE);

    const panel = gameOverPanel(page);
    await expect(panel.getByRole('heading')).toHaveText('Black wins');
    await expect(panel).toContainText('by checkmate');
  });

  test('the page behind the panel cannot be used', async ({ page }) => {
    // Steps: play Fool's Mate, then click where the Start New Game button is, behind the open
    // panel.
    // Expect: the click does nothing: the panel stays open and the game is still over, so nothing
    // behind the panel can be pressed by accident.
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
    // Steps: play Fool's Mate, press Rematch in the panel, then play 1. e4.
    // Expect: the panel closes and a new game starts from the starting position with full clocks,
    // and it takes moves.
    await playMoves(page, FOOLS_MATE);

    await gameOverPanel(page).getByRole('button', { name: 'Rematch' }).click();

    await expect(gameOverPanel(page)).toBeHidden();
    await expect(page.locator('#status')).toHaveText('White to move');
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
    await expect.poll(() => boardPieces(page)).toEqual(START_PIECES);
    await clickMove(page, 'e2e4');
  });

  test('focus stays in the panel and goes back to Resign when it closes', async ({ page }) => {
    // Steps: play 1. e4 and resign with two clicks, then press Tab three times, Shift+Tab once, and
    // Esc.
    // Expect: the panel opens with focus on Rematch; Tab moves through Copy PGN and Close and wraps
    // back to Rematch, and Shift+Tab wraps back to Close, so the keyboard never leaves the panel;
    // Esc closes it and puts focus back on Resign.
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
    // Steps: play Fool's Mate and press Copy PGN in the panel.
    // Expect: the button says "Copied!", and the clipboard holds the seven standard PGN tags
    // (Event, Site "KnightSky", today's Date, Round "-", White, Black, Result "0-1") followed by
    // "1. f3 e5 2. g4 Qh4# 0-1".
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
    // Steps: with the picker open for the b7 pawn taking the rook on a8, choose Knight.
    // Expect: the picker closes, a white knight (not the default queen) stands on a8, and it is
    // Black's move.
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
      // Steps: with the picker open, cancel it (one test each for the ✕ button, Esc, and a click
      // elsewhere on the board).
      // Expect: the picker closes, the pawn goes back to b7, the black rook is still on a8, and it
      // is still White's move.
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
    // Steps: with the picker open for a promotion on a8, look at where its buttons are.
    // Expect: they form one column that starts on a8 and runs down the board, in the order queen,
    // knight, rook, bishop, then ✕.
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
    // Steps: with the picker open, press ArrowUp, ArrowDown, ArrowDown, then Enter.
    // Expect: focus starts on the queen, ArrowUp wraps round to ✕, ArrowDown comes back to the
    // queen and then the knight, and Enter promotes to a knight.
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
    // Steps: choose Bot Easy, play 1. e4, wait for the bot, then play 2. d4.
    // Expect: the bot answers within 5 seconds (it is White's move again), and the board takes the
    // next move, so a bot reply never leaves the board stuck.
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
    // Steps: choose Bot Easy and Play Black, pick up White's g1 knight, then play 1... e5.
    // Expect: the board turns with Black at the bottom, the bot plays White's first move by itself,
    // White's pieces can't be picked up (no squares marked), and Black's pieces can be moved.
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

// The demo's Player vs Player mode lets a test play both sides, so it can reach any position.
// The tests below use that to check features the demo shares with the Play screen
// (src/app/board/), which can't be set up there because the computer picks its own moves.

/**
 * The glyphs and the words beside one side's name: what is seen, and what screen readers hear.
 *
 * @param {Page} page
 * @param {'white' | 'black'} color
 */
function material(page, color) {
  const element = page.locator(`#${color}-material`);
  return {
    glyphs: element.locator('[aria-hidden="true"]'),
    words: element.locator('.visually-hidden'),
  };
}

/**
 * The ids of the two player rows, top to bottom.
 *
 * @param {Page} page
 */
function rowOrder(page) {
  return page.locator('#black-row, #white-row').evaluateAll((rows) => rows.map((row) => row.id));
}

test.describe('demo: material', () => {
  test('a captured pawn shows beside the side that took it, with the lead', async ({ page }) => {
    // Steps: play 1. e4 d5 2. exd5, so White wins a pawn.
    // Expect: White's row shows a black pawn and "+1", screen readers hear "Captured: pawn.
    // Up 1." instead of the glyphs, and Black's row shows nothing.
    await playMoves(page, ['e2e4', 'd7d5', 'e4d5']);

    await expect(material(page, 'white').glyphs).toHaveText('♟ +1');
    await expect(material(page, 'white').words).toHaveText('Captured: pawn. Up 1.');
    await expect(material(page, 'black').glyphs).toHaveText('');
  });

  test('after an even trade both sides show their capture and neither shows a lead', async ({
    page,
  }) => {
    // Steps: play 1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4, so each side takes a pawn.
    // Expect: White's row shows a black pawn and Black's a white pawn, with no "+N" on either,
    // and screen readers hear "Captured: pawn." for each.
    await playMoves(page, ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f3e5', 'f6e4']);

    await expect(material(page, 'white').glyphs).toHaveText('♟');
    await expect(material(page, 'black').glyphs).toHaveText('♙');
    await expect(material(page, 'white').words).toHaveText('Captured: pawn.');
    await expect(material(page, 'black').words).toHaveText('Captured: pawn.');
  });
});

test.describe("demo: can't-move feedback", () => {
  test('picking up a piece that cannot answer check blinks the king', async ({ page }) => {
    // Steps: play 1. e4 e5 2. Qh5 Nc6 3. Qxf7+, so Black is in check, then pick up Black's a7
    // pawn, which can't get Black out of check.
    // Expect: Black's king square (e8) blinks, the pawn shows no moves, and screen readers hear
    // "Can't move: your king is in check".
    await playMoves(page, ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7']);

    await clickSquare(page, 'a7');

    // e8 is the fifth column of the top row with White at the bottom: 50% across, 0% down.
    await expect(page.locator('.king-alert')).toHaveAttribute('style', /left: 50%; top: 0%/);
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
    await expect(announcement(page)).toHaveText("Can't move: your king is in check");
  });

  test('picking up a pinned piece blinks the king and says it is pinned', async ({ page }) => {
    // Steps: play 1. e4 e5 2. d3 Bb4+ 3. Nc3 Nf6, so White's c3 knight is pinned to its king by
    // the bishop on b4, then pick up that knight.
    // Expect: White's king square (e1) blinks, and screen readers hear "Can't move: that piece
    // is pinned", so the player learns why, not just that it can't move.
    await playMoves(page, ['e2e4', 'e7e5', 'd2d3', 'f8b4', 'b1c3', 'g8f6']);

    await clickSquare(page, 'c3');

    // e1 is the fifth column of the bottom row: 50% across, 87.5% down.
    await expect(page.locator('.king-alert')).toHaveAttribute('style', /left: 50%; top: 87.5%/);
    await expect(announcement(page)).toHaveText("Can't move: that piece is pinned");
  });
});

test.describe('demo: opening name', () => {
  test('the Italian Game is named, and a new game clears the name', async ({ page }) => {
    // Steps: play 1. e4 e5 2. Nf3 Nc6 3. Bc4, then press Start New Game.
    // Expect: the page shows "C50 · Italian Game" after the moves, and nothing once the new game
    // starts.
    await playMoves(page, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4']);

    await expect(page.locator('#opening')).toHaveText('C50 · Italian Game');

    await page.getByRole('button', { name: 'Start New Game' }).click();
    await expect(page.locator('#opening')).toHaveText('');
  });
});

test.describe('demo: flip', () => {
  test('F turns the board, swaps the rows and keeps the picked-up piece', async ({ page }) => {
    // Steps: pick up the g1 knight, then press F.
    // Expect: Black is now at the bottom, so Black's row (name, clock, captures) moves below the
    // board and White's above it; the knight stays picked up with its two squares marked; and
    // screen readers hear "Board flipped, Black at the bottom".
    await clickSquare(page, 'g1');
    expect(await rowOrder(page)).toEqual(['black-row', 'white-row']);

    await page.keyboard.press('f');

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    expect(await rowOrder(page)).toEqual(['white-row', 'black-row']);
    expect(await markedSquares(page, 'move-dest')).toEqual(['f3', 'h3']);
    await expect(announcement(page)).toHaveText('Board flipped, Black at the bottom');
  });

  test('F flips the board behind the game-over panel and keeps the panel open', async ({
    page,
  }) => {
    // Steps: play Fool's Mate so the game-over panel opens, then press F.
    // Expect: the board turns so Black is at the bottom, and the panel stays open.
    await playMoves(page, FOOLS_MATE);
    await expect(gameOverPanel(page)).toBeVisible();

    await page.keyboard.press('f');

    await expect(page.locator('.cg-wrap')).toHaveClass(/orientation-black/);
    await expect(gameOverPanel(page)).toBeVisible();
  });
});

test.describe('demo: settings', () => {
  test('with 3+2, the clocks start at 3:00 and a move adds 2 seconds', async ({ page }) => {
    // Steps: choose 3+2 before the first move, then play 1. e4.
    // Expect: both clocks change to 3:00 at once, and after the move White's clock shows 3:02.
    await page.getByLabel('Time control').selectOption('3+2');
    expect(await readClocks(page)).toEqual({ white: '3:00', black: '3:00' });

    await clickMove(page, 'e2e4');

    await expect(page.locator('#white-clock')).toHaveText('3:02');
  });

  test('No clock hides both clocks', async ({ page }) => {
    // Steps: choose "No clock" before the first move.
    // Expect: neither clock is shown.
    await page.getByLabel('Time control').selectOption('none');

    await expect(page.locator('#white-clock')).toBeHidden();
    await expect(page.locator('#black-clock')).toBeHidden();
  });

  test('the time control has its own label, outside the colour buttons', async ({ page }) => {
    // Steps: open the demo.
    // Expect: the time control dropdown is found by its own "Time control" label, and it is not
    // part of the "Your colour" group, so screen readers don't read it as a colour choice.
    await expect(page.getByLabel('Time control')).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Your colour' }).getByRole('combobox'),
    ).toHaveCount(0);
  });

  test('the Bot Elo slider names the strength and is remembered after a reload', async ({
    page,
  }) => {
    // Steps: press Bot Elo, move the slider to 2400, then reload the page.
    // Expect: the page shows "vs Stockfish ≈2400", and after the reload the slider is still at
    // 2400.
    await page.getByRole('button', { name: 'Bot Elo' }).click();
    await page.locator('#bot-elo').fill('2400');

    await expect(page.locator('#opponent')).toHaveText('vs Stockfish ≈2400');

    await page.reload();
    await expect(page.locator('#bot-elo')).toHaveValue('2400');
  });

  test('the Sound button is a toggle that keeps its label', async ({ page }) => {
    // Steps: press the Sound button.
    // Expect: it starts pressed (sound on), reads as not pressed after the click (sound off),
    // and its label stays "Sound" both times, so screen readers announce it as a toggle.
    const sound = page.getByRole('button', { name: 'Sound' });
    await expect(sound).toHaveAttribute('aria-pressed', 'true');

    await sound.click();

    await expect(sound).toHaveAttribute('aria-pressed', 'false');
    await expect(sound).toHaveText('Sound');
  });
});

test.describe('demo: entry', () => {
  test('without signing in there is no online section, and Back to sign in works', async ({
    page,
  }) => {
    // Steps: open the demo without signing in, then press "Back to sign in".
    // Expect: there is no "Your online games" section, and the link leads to the sign-in page.
    await expect(page.getByRole('heading', { name: 'Your online games' })).toBeHidden();

    await page.getByRole('link', { name: 'Back to sign in' }).click();

    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('opening with ?mode=bot starts a game against Bot Easy', async ({ page }) => {
    // Steps: open the demo with "?mode=bot" in the address, as the old guest link did.
    // Expect: the Bot Easy button is selected and the page says "vs Bot Easy".
    await page.goto('/chessground-demo/?mode=bot');

    await expect(page.getByRole('button', { name: 'Bot Easy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('#opponent')).toHaveText('vs Bot Easy');
  });
});
