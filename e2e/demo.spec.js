// @ts-check
import { expect, test } from '@playwright/test';
import {
  boardPieces,
  clickMove,
  clickSquare,
  clickSquares,
  dragPiece,
  markedSquares,
} from './board.js';

/** @typedef {import('@playwright/test').Page} Page */

/** The pieces at the start, in the form boardPieces returns. */
const START_PIECES = (() => {
  /** @type {Record<string, string>} */
  const pieces = {};
  const backRank = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
  [...'abcdefgh'].forEach((file, index) => {
    pieces[`${file}1`] = `white ${backRank[index]}`;
    pieces[`${file}2`] = 'white pawn';
    pieces[`${file}7`] = 'black pawn';
    pieces[`${file}8`] = `black ${backRank[index]}`;
  });
  return pieces;
})();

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
 * Checks that the game has ended: the clocks stop and no piece can move.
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
    await playMoves(page, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);

    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
    await expectFrozen(page);
  });

  test('threefold repetition is a draw', async ({ page }) => {
    await playMoves(page, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);

    await expect(page.locator('#status')).toHaveText('Draw by threefold repetition.');
  });

  test('New Game resets the board, clocks and status after a game ends', async ({ page }) => {
    await playMoves(page, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');

    await page.getByRole('button', { name: 'Start New Game' }).click();

    await expect(page.locator('#status')).toHaveText('White to move');
    expect(await readClocks(page)).toEqual({ white: '10:00', black: '10:00' });
    expect(await boardPieces(page)).toEqual(START_PIECES);
    await clickMove(page, 'e2e4');
  });

  test('resigning gives the opponent the win and freezes the game', async ({ page }) => {
    await clickMove(page, 'e2e4');

    // It is Black's turn, so Black resigns.
    await page.getByRole('button', { name: 'Resign' }).click();

    await expect(page.locator('#status')).toHaveText('White wins by resignation.');
    await expectFrozen(page);
  });
});

test.describe('local 1v1: promotion', () => {
  test.beforeEach(async ({ page }) => {
    // The a-pawn captures its way to b7; next it can take the rook on a8.
    await playMoves(page, ['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'g8f6']);
    await clickSquares(page, 'b7a8');
    await expect(page.getByRole('dialog', { name: 'Promote pawn to' })).toBeVisible();
  });

  test('the picker promotes to the chosen piece', async ({ page }) => {
    // A knight, not a queen, proves the choice is used rather than the default.
    await page.getByRole('button', { name: 'Knight' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('#status')).toHaveText('Black to move');
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white knight');
  });

  test('the picker works with the keyboard only', async ({ page }) => {
    // The dialog focuses Queen first; Tab moves through Rook and Bishop to Knight.
    await expect(page.getByRole('button', { name: 'Queen' })).toBeFocused();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
    }
    await expect(page.getByRole('button', { name: 'Knight' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('#status')).toHaveText('Black to move');
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white knight');
  });

  for (const [how, cancel] of /** @type {const} */ ([
    [
      'the Cancel button',
      (/** @type {Page} */ page) => page.getByRole('button', { name: 'Cancel' }).click(),
    ],
    ['Esc', (/** @type {Page} */ page) => page.keyboard.press('Escape')],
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
