/**
 * Integration tests for the bot page's game logic (#172): whole games played through the game
 * adapter (`game.js`) together with the shared board modules and engine features from #95. Only
 * real modules, no mocks and no DOM; the browser side is covered by the Playwright tests (#52).
 *
 * To add a scenario, play its moves with `play()` and check what the page would show.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  GameStatetoFEN,
  loadOpeningBook,
  openingAfterMoves,
  replayPGN,
} from '../../../engine/index.js';
import { resultToken } from '../../board/gameOver.js';
import { capturedSummary } from '../../board/material.js';
import { createClock } from '../clock.js';
import { createGame } from '../game.js';
import { timeControl } from '../timeControl.js';

/**
 * Plays UCI moves through the adapter, failing the test on the first illegal one.
 * @param {ReturnType<typeof createGame>} game
 * @param {string[]} moves
 */
function play(game, moves) {
  for (const uci of moves) {
    const result = game.move(uci);
    expect(result.ok, `${uci} should be legal`).toBe(true);
  }
  return game;
}

/** A new game with these moves played. */
const gameAfter = (moves) => play(createGame(), moves);

/** @type {import('../../../engine/openings.js').OpeningBook} */
let book;
// Through the engine's public API, as the page loads it (#195).
beforeAll(async () => {
  book = await loadOpeningBook();
});

/** What the page shows: material, opening and the PGN the panel would copy. */
function pageView(game) {
  return {
    fen: game.fen(),
    captured: capturedSummary(game.states()),
    opening: openingAfterMoves(game.moves(), book),
    pgn: game.pgn(),
  };
}

describe('bot page game logic, end to end', () => {
  it("Fool's Mate: mate, result, and a PGN the engine replays to the same position", () => {
    const game = gameAfter(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    const { status, winner } = game.status();
    expect(status).toBe('checkmate');
    expect(winner).toBe('black');

    const pgn = game.pgn(resultToken(winner));
    expect(pgn).toBe('1. f3 e5 2. g4 Qh4# 0-1');
    const replayed = replayPGN(pgn);
    expect(replayed.ok).toBe(true);
    expect(GameStatetoFEN(replayed.value)).toBe(game.fen());
  });

  it('Italian Game with trades: the opening is named and captures add up', () => {
    // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7
    const game = gameAfter([
      'e2e4',
      'e7e5',
      'g1f3',
      'b8c6',
      'f1c4',
      'g8f6',
      'f3g5',
      'd7d5',
      'e4d5',
      'f6d5',
      'g5f7',
    ]);
    const { opening, captured } = pageView(game);
    expect(opening?.name).toMatch(/^Italian Game: Two Knights Defense/);
    expect(captured).toEqual({
      white: { pieces: '♟♟', plus: 1 },
      black: { pieces: '♙', plus: 0 },
    });
  });

  it('undo then a different move matches a game played straight through', () => {
    const undone = gameAfter(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6']);
    expect(undone.undo(2)).toBe(true);
    play(undone, ['f1c4', 'f8c5']);

    const straight = gameAfter(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']);
    expect(pageView(undone)).toEqual(pageView(straight));
    expect(pageView(undone).opening?.name).toBe('Italian Game: Giuoco Piano');
  });

  it('promotion with a capture: only the taken piece counts, and the PGN shows it', () => {
    // 1. a4 b5 2. axb5 a6 3. bxa6 Bb7 4. axb7 Nc6 5. bxa8=N
    const game = gameAfter([
      'a2a4',
      'b7b5',
      'a4b5',
      'a7a6',
      'b5a6',
      'c8b7',
      'a6b7',
      'b8c6',
      'b7a8n',
    ]);
    const { captured, pgn } = pageView(game);
    // White took two pawns, a bishop and a rook; the promotion itself is not a capture.
    expect(captured.white.pieces).toBe('♜♝♟♟');
    expect(captured.black.pieces).toBe('');
    expect(captured.white.plus).toBe(1 + 1 + 3 + 5 + (3 - 1)); // the pawn became a knight
    expect(pgn).toContain('bxa8=N');
  });

  it('in check: whyNoMoves explains stuck pieces and every legal move answers the check', () => {
    // 1. e4 e5 2. Qh5 Nc6 3. Qxf7+: Black's king must take the queen.
    const game = gameAfter(['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7']);
    expect(game.status().inCheck).toBe(true);
    expect(game.whyNoMoves('a7')).toBe('check');
    expect(game.whyNoMoves('e8')).toBeNull();
    expect([...game.legalMoves()]).toEqual([['e8', ['f7']]]);
  });

  it('a 3+2 clock adds the increment after every move, and undo puts both clocks back', () => {
    let now = 0;
    const clock = createClock({ ...timeControl('3+2'), now: () => now });
    const game = createGame();
    // Each side thinks 5 s per move; the clock first runs once White has moved, like play(),
    // which gives the game both clocks before each move (#194).
    for (const uci of ['e2e4', 'e7e5', 'g1f3', 'b8c6']) {
      if (game.moves().length > 0) {
        now += 5000;
      }
      game.move(uci, clock.snapshot());
      clock.start(game.turn());
    }
    // White: +2 s for each of its two moves, -5 s for the second (the first was before the clock ran).
    expect(clock.remaining('white')).toBe(180000 + 2000 - 5000 + 2000);
    // Black: two moves, -10 s, +4 s.
    expect(clock.remaining('black')).toBe(180000 - 10000 + 4000);

    // White thinks a while, then undoes its move and Black's reply: back across a turn change.
    now += 7000;
    const before = /** @type {Record<'white' | 'black', number>} */ (game.clocksBefore(2));
    game.undo(2);
    clock.restore(before);
    clock.start(game.turn());
    expect(game.turn()).toBe('white');
    expect(clock.snapshot()).toEqual(before);
    now += 1000; // and White's clock runs again from there
    expect(clock.remaining('white')).toBe(before.white - 1000);
  });

  it('threefold repetition is a draw with the 1/2-1/2 result', () => {
    const game = gameAfter(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
    const { status, winner, drawReason } = game.status();
    expect(status).toBe('draw');
    expect(drawReason).toBe('threefold-repetition');
    expect(game.pgn(resultToken(winner))).toMatch(/ 1\/2-1\/2$/);
  });
});
