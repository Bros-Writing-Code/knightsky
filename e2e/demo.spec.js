// @ts-check
import { expect, test } from '@playwright/test';
import { boardPieces, clickMove, dragPiece } from './board.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#status')).toHaveText('White to move');
});

test.describe('local 1v1', () => {
  test("Fool's Mate ends the game in checkmate", async ({ page }) => {
    for (const move of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) {
      await clickMove(page, move);
    }

    await expect(page.locator('#status')).toHaveText('Checkmate. Black wins.');
  });

  test('an illegal move is rejected and the piece snaps back', async ({ page }) => {
    await dragPiece(page, 'e2', 'e5');

    await expect(page.locator('#status')).toHaveText('White to move');
    const pieces = await boardPieces(page);
    expect(pieces.e2).toBe('white pawn');
    expect(pieces.e5).toBeUndefined();
  });

  test('a pawn reaching the last rank becomes a queen', async ({ page }) => {
    // The a-pawn captures its way to b7, then takes the rook on a8.
    for (const move of ['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'g8f6', 'b7a8']) {
      await clickMove(page, move);
    }

    await expect(page.locator('#status')).toHaveText('Black to move');
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white queen');
  });

  // Turn on when #79 adds a promotion picker: it should offer a choice
  // instead of always making a queen.
  test.fixme('a pawn reaching the last rank shows the promotion picker', async () => {});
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
});
