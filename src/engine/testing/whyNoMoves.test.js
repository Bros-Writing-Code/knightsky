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
