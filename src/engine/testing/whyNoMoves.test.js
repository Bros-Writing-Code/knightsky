import { describe, expect, it } from 'vitest';
import { createGame, whyNoMoves } from '../index.js';

/** "e2" → { row, col }, with row 0 = rank 8. */
const at = (name) => ({ row: 8 - Number(name[1]), col: name.charCodeAt(0) - 97 });

describe('whyNoMoves', () => {
  it('is null for a piece with legal moves, a blocked piece, or the other side', () => {
    const start = createGame();
    expect(whyNoMoves(start, at('e2'))).toBeNull();
    expect(whyNoMoves(start, at('a1'))).toBeNull(); // blocked by its own pieces
    expect(whyNoMoves(start, at('e7'))).toBeNull(); // Black's pawn on White's turn
    expect(whyNoMoves(start, at('e4'))).toBeNull(); // empty square
  });

  it("says 'pinned' for a piece that would expose its king", () => {
    // White knight on d2 pinned by the bishop on b4 to the king on e1.
    const state = createGame('4k3/8/8/8/1b6/8/3N4/4K3 w - - 0 1');
    expect(whyNoMoves(state, at('d2'))).toBe('pinned');
  });

  it("says 'check' for a piece that can't help with check", () => {
    // White in check from the rook on e8; the knight on a1 can't block or capture.
    const state = createGame('4r1k1/8/8/8/8/8/8/N3K3 w - - 0 1');
    expect(whyNoMoves(state, at('a1'))).toBe('check');
  });

  it("says 'check' for a blocked piece when its side is in check", () => {
    // White in check from the bishop on b4; the rook on a1 is boxed in by its own pawns and knight.
    const state = createGame('4k3/8/8/8/1b6/8/PP6/RN2K3 w - - 0 1');
    expect(whyNoMoves(state, at('a1'))).toBe('check');
    // #192's example: Black in check from the queen on f7; the bishop on c8 is boxed in.
    const qf7 = createGame('r1bqkbnr/pppp1Qpp/2n5/4p3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3');
    expect(whyNoMoves(qf7, at('c8'))).toBe('check');
  });

  it('is null for a king out of check with nowhere safe to go', () => {
    // The king on h1 can't move (the rooks cover g1, g2 and h2), but it isn't pinned.
    const state = createGame('2k3r1/8/8/8/8/P7/1r6/7K w - - 0 1');
    expect(whyNoMoves(state, at('h1'))).toBeNull();
    // #192's example: the king on a1 is boxed in by the rooks on b8 and h2.
    expect(whyNoMoves(createGame('1r2k3/8/8/8/8/4P3/7r/K7 w - - 0 1'), at('a1'))).toBeNull();
  });

  it('is null for a pinned piece that can still move along the pin', () => {
    // The rook on e2 is pinned to the king on e1 by the rook on e8, but can move up the e-file.
    const state = createGame('4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1');
    expect(whyNoMoves(state, at('e2'))).toBeNull();
  });

  it('is null for a piece that can answer the check', () => {
    // The rook on a5 can block on e5.
    const state = createGame('4r1k1/8/8/R7/8/8/8/4K3 w - - 0 1');
    expect(whyNoMoves(state, at('a5'))).toBeNull();
  });

  it('is null once the game is over', () => {
    const mate = createGame('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
    expect(whyNoMoves(mate, at('h8'))).toBeNull();
  });
});
