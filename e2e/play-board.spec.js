// @ts-check
// Board behaviour on the Play page that used to be tested only on the demo page (demo.spec.js,
// removed with the demo): special moves, check, can't-move feedback, material, the promotion
// picker, checkmate, the game-over panel's focus, the Resign button's reset, and two players on
// one device. In computer games the computer is scripted (fakeBot.js), so each test plays a known
// line.
import { expect, test } from '@playwright/test';
import {
  announcement,
  boardPieces,
  clickMove,
  clickSquare,
  clickSquares,
  markedSquares,
} from './board.js';
import { scriptBot } from './fakeBot.js';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('@playwright/test').BrowserContext} BrowserContext */

test.beforeEach(async ({ context }) => {
  // Refuse anything outside the dev server. Routes added later are checked first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
});

/**
 * Starts a game against the scripted computer, with no clock.
 *
 * @param {Page} page
 * @param {BrowserContext} context
 * @param {string[]} replies the computer's moves, in order
 * @param {'white' | 'black'} [color] my colour
 */
async function startGame(page, context, replies, color = 'white') {
  await scriptBot(context, replies);
  await page.goto('/play.html?mode=bot');
  await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  await page.locator('#bot-color').selectOption(color);
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.getByRole('heading', { name: 'Play the computer' })).toBeHidden();
}

/**
 * The moves in the move list, in order.
 *
 * @param {Page} page
 */
async function listedMoves(page) {
  const cells = page.locator('#move-list li span:nth-child(2), #move-list li span:nth-child(3)');
  return (await cells.allTextContents()).filter(Boolean);
}

/**
 * Plays my moves; after each one, waits until the computer has answered it.
 *
 * @param {Page} page
 * @param {string[]} moves UCI moves
 */
async function play(page, moves) {
  for (const move of moves) {
    const before = (await listedMoves(page)).length;
    await clickSquares(page, move);
    await expect.poll(async () => (await listedMoves(page)).length).toBe(before + 2);
  }
  await expect(page.locator('#game-status')).toHaveText('Your move');
}

/**
 * The captured pieces shown on my card or the computer's.
 *
 * @param {Page} page
 * @param {'player' | 'opponent'} who
 */
function material(page, who) {
  const element = page.locator(`#${who}-material`);
  return {
    glyphs: element.locator('[aria-hidden="true"]'),
    words: element.locator('.visually-hidden'),
  };
}

/** @param {Page} page */
const picker = (page) => page.getByRole('dialog', { name: 'Promote pawn to' });

/**
 * Plays to a position where my b7 pawn can take the rook on a8, and opens the picker.
 *
 * @param {Page} page
 * @param {BrowserContext} context
 */
async function openPromotionPicker(page, context) {
  await startGame(page, context, ['b7b5', 'a7a6', 'c8b7', 'g8f6']);
  await play(page, ['a2a4', 'a4b5', 'b5a6', 'a6b7']);
  await clickSquares(page, 'b7a8');
  await expect(picker(page)).toBeVisible();
}

test.describe('computer game: special moves', () => {
  test('castling moves the rook too', async ({ page, context }) => {
    // Steps: play 1. e4 e5 2. Nf3 Nf6 3. Bc4 Bc5 4. O-O.
    // Expect: the king lands on g1 and the rook jumps from h1 to f1.
    await startGame(page, context, ['e7e5', 'g8f6', 'f8c5', 'a7a6']);
    await play(page, ['e2e4', 'g1f3', 'f1c4', 'e1g1']);

    const { e1, f1, g1, h1 } = await boardPieces(page);
    expect({ e1, f1, g1, h1 }).toEqual({
      e1: undefined,
      f1: 'white rook',
      g1: 'white king',
      h1: undefined,
    });
  });

  test('en passant removes the captured pawn', async ({ page, context }) => {
    // Steps: play 1. e4 a6 2. e5 d5 3. exd6, taking the d-pawn en passant.
    // Expect: the white pawn lands on d6 and the black pawn on d5 is gone.
    await startGame(page, context, ['a7a6', 'd7d5', 'h7h6']);
    await play(page, ['e2e4', 'e4e5', 'e5d6']);

    const { d5, d6, e5 } = await boardPieces(page);
    expect({ d5, d6, e5 }).toEqual({ d5: undefined, d6: 'white pawn', e5: undefined });
  });
});

test.describe("computer game: check and can't-move feedback", () => {
  test('in check, my king is marked, and a piece that cannot help blinks it', async ({
    page,
    context,
  }) => {
    // Steps: play 1. e4 e5 2. d3 Bb4+, so I am in check, then pick up my h2 pawn.
    // Expect: e1 is marked as in check, it blinks, the pawn shows no moves, and screen readers
    // hear "Can't move: your king is in check".
    await startGame(page, context, ['e7e5', 'f8b4']);
    await play(page, ['e2e4', 'd2d3']);
    expect(await markedSquares(page, 'check')).toEqual(['e1']);

    await clickSquare(page, 'h2');

    // e1 is the fifth column of the bottom row: 50% across, 87.5% down.
    await expect(page.locator('.king-alert')).toHaveAttribute('style', /left: 50%; top: 87.5%/);
    expect(await markedSquares(page, 'move-dest')).toEqual([]);
    await expect(announcement(page)).toHaveText("Can't move: your king is in check");
  });

  test('picking up a pinned piece blinks the king and says it is pinned', async ({
    page,
    context,
  }) => {
    // Steps: play 1. e4 e5 2. d3 Bb4+ 3. Nc3 Nf6, so my c3 knight is pinned, then pick it up.
    // Expect: e1 blinks and screen readers hear "Can't move: that piece is pinned".
    await startGame(page, context, ['e7e5', 'f8b4', 'g8f6']);
    await play(page, ['e2e4', 'd2d3', 'b1c3']);

    await clickSquare(page, 'c3');

    await expect(page.locator('.king-alert')).toHaveAttribute('style', /left: 50%; top: 87.5%/);
    await expect(announcement(page)).toHaveText("Can't move: that piece is pinned");
  });
});

test.describe('computer game: material', () => {
  test('a captured pawn shows beside the side that took it, with the lead', async ({
    page,
    context,
  }) => {
    // Steps: play 1. e4 d5 2. exd5 a6, so I win a pawn.
    // Expect: my card shows a black pawn and "+1", screen readers hear "Captured: pawn. Up 1.",
    // and the computer's card shows nothing.
    await startGame(page, context, ['d7d5', 'a7a6']);
    await play(page, ['e2e4', 'e4d5']);

    await expect(material(page, 'player').glyphs).toHaveText('♟ +1');
    await expect(material(page, 'player').words).toHaveText('Captured: pawn. Up 1.');
    await expect(material(page, 'opponent').glyphs).toHaveText('');
  });

  test('after an even trade both sides show their capture and neither shows a lead', async ({
    page,
    context,
  }) => {
    // Steps: play 1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4.
    // Expect: each card shows the pawn it took, with no "+N".
    await startGame(page, context, ['e7e5', 'g8f6', 'f6e4']);
    await play(page, ['e2e4', 'g1f3', 'f3e5']);

    await expect(material(page, 'player').glyphs).toHaveText('♟');
    await expect(material(page, 'opponent').glyphs).toHaveText('♙');
    await expect(material(page, 'player').words).toHaveText('Captured: pawn.');
    await expect(material(page, 'opponent').words).toHaveText('Captured: pawn.');
  });
});

test.describe('computer game: promotion picker', () => {
  test('the picker promotes to the chosen piece', async ({ page, context }) => {
    // Steps: with the picker open for b7 takes a8, choose Knight.
    // Expect: the picker closes and a white knight (not the default queen) stands on a8.
    await openPromotionPicker(page, context);

    await page.getByRole('button', { name: 'Knight' }).click();

    await expect(picker(page)).toBeHidden();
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
    test(`cancelling the picker with ${how} takes the move back`, async ({ page, context }) => {
      // Steps: with the picker open, cancel it.
      // Expect: the picker closes, the pawn is back on b7, the rook still on a8, and it is
      // still my move.
      await openPromotionPicker(page, context);

      await cancel(page);

      await expect(picker(page)).toBeHidden();
      await expect(page.locator('#game-status')).toHaveText('Your move');
      await expect
        .poll(async () => {
          const { b7, a8 } = await boardPieces(page);
          return { b7, a8 };
        })
        .toEqual({ b7: 'white pawn', a8: 'black rook' });
    });
  }
});

test.describe('computer game: promotion picker layout and keys', () => {
  test('the picker drops from the promotion square: queen, knight, rook, bishop, then ✕', async ({
    page,
    context,
  }) => {
    // Steps: with the picker open for a promotion on a8, look at where its buttons are.
    // Expect: one column from a8 down the board, in the order queen, knight, rook, bishop, ✕.
    await openPromotionPicker(page, context);
    const boxes = [];
    for (const name of ['Queen', 'Knight', 'Rook', 'Bishop', 'Cancel']) {
      const box = await picker(page).getByRole('button', { name }).boundingBox();
      if (!box) {
        throw new Error(`${name} is not visible`);
      }
      boxes.push(box);
    }
    const board = await page.locator('cg-board').boundingBox();
    if (!board) {
      throw new Error('Board is not visible');
    }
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

  test('the arrow keys move along the picker and Enter chooses', async ({ page, context }) => {
    // Steps: with the picker open, press ArrowUp, ArrowDown, ArrowDown, then Enter.
    // Expect: focus starts on the queen, wraps round to ✕ and back, and Enter takes the knight.
    await openPromotionPicker(page, context);
    await expect(picker(page).getByRole('button', { name: 'Queen' })).toBeFocused();

    await page.keyboard.press('ArrowUp');
    await expect(picker(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker(page).getByRole('button', { name: 'Queen' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker(page).getByRole('button', { name: 'Knight' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(picker(page)).toBeHidden();
    await expect.poll(async () => (await boardPieces(page)).a8).toBe('white knight');
  });
});

test.describe('computer game: endings', () => {
  test("Fool's Mate ends the game in checkmate and the panel says I won", async ({
    page,
    context,
  }) => {
    // Steps: play Black against 1. f3 and 2. g4, answering 1... e5 and 2... Qh4#.
    // Expect: the game-over panel says I won by checkmate.
    await startGame(page, context, ['f2f3', 'g2g4'], 'black');
    await expect(page.locator('#game-status')).toHaveText('Your move');
    await play(page, ['e7e5']);

    await clickSquares(page, 'd8h4');

    const panel = page.locator('dialog.game-over');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('checkmate');
  });

  test('focus stays in the panel, then goes to New game when it closes', async ({
    page,
    context,
  }) => {
    // Steps: play 1. e4 and resign with two clicks, then Tab through the panel and press Esc.
    // Expect: focus never leaves the panel's buttons, and Esc closes it and puts focus on New
    // game, since Resign is disabled once the game ends (#260).
    await startGame(page, context, ['e7e5']);
    await play(page, ['e2e4']);
    const resign = page.locator('#resign');
    await resign.click();
    await resign.click();

    const panel = page.locator('dialog.game-over');
    await expect(panel).toBeVisible();
    const buttons = panel.getByRole('button');
    const count = await buttons.count();
    await expect(buttons.first()).toBeFocused();
    for (let i = 0; i < count; i += 1) {
      await page.keyboard.press('Tab');
    }
    await expect(buttons.first()).toBeFocused(); // wrapped round, never left the panel
    await page.keyboard.press('Shift+Tab');
    await expect(buttons.last()).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.locator('#new-game')).toBeFocused();
  });

  test('an unconfirmed Resign goes back after 3 seconds', async ({ page, context }) => {
    // Steps: play 1. e4, press Resign once and wait.
    // Expect: after 3 seconds the button reads "Resign" again, so a late click only asks again.
    await startGame(page, context, ['e7e5']);
    await play(page, ['e2e4']);
    const resign = page.locator('#resign');
    await resign.click();
    await expect(resign).toHaveText('Confirm resign?');

    await expect(resign).toHaveText('Resign', { timeout: 5000 });

    await resign.click();
    await expect(resign).toHaveText('Confirm resign?');
    await expect(page.locator('dialog.game-over')).toBeHidden();
  });
});

/**
 * Starts a game for two players on one device (#260), with no clock.
 *
 * @param {Page} page
 */
async function startTwoPlayers(page) {
  await page.goto('/play.html?mode=bot');
  await expect(page.locator('#game-status')).toHaveText('Choose settings to start.');
  await page.locator('#bot-opponent').selectOption('pvp');
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('#game-status')).toHaveText('White to move');
}

test.describe('two players', () => {
  test('neither side can move out of turn', async ({ page }) => {
    // Steps: try to move a black pawn before White has moved, then play 1. e4; then try a second
    // white move, d2-d4, and play 1... e5.
    // Expect: neither out-of-turn move happens: the black e-pawn stays on e7 until Black's turn,
    // and White's d-pawn stays on d2.
    await startTwoPlayers(page);

    await clickSquares(page, 'e7e5');
    await clickMove(page, 'e2e4');
    expect((await boardPieces(page)).e7).toBe('black pawn');

    await clickSquares(page, 'd2d4');
    await clickMove(page, 'e7e5');
    const pieces = await boardPieces(page);
    expect(pieces.d2).toBe('white pawn');
    expect(pieces.d4).toBeUndefined();
  });

  test('threefold repetition is a draw', async ({ page }) => {
    // Steps: both sides move a knight out and back twice: 1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6
    // 4. Ng1 Ng8.
    // Expect: the starting position has come up three times, so the game ends in a draw by
    // threefold repetition.
    await startTwoPlayers(page);

    for (const move of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1']) {
      await clickMove(page, move);
    }
    await clickSquares(page, 'f6g8');

    await expect(page.locator('dialog.game-over')).toBeVisible();
    await expect(page.locator('dialog.game-over')).toContainText(/repetition/i);
  });
});
