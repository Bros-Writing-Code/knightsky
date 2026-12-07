import { describe, expect, it, vi } from 'vitest';
import { MAX_PREMOVES, createPremoveQueue } from '../premoves.js';

/** A stand-in Chessground board with a white pawn on e2 and a knight on g1. */
function fakeGround() {
  const pieces = new Map([
    ['e2', { role: 'pawn', color: 'white' }],
    ['g1', { role: 'knight', color: 'white' }],
  ]);
  return {
    state: { pieces },
    cancelPremove: vi.fn(),
    setAutoShapes: vi.fn(),
    setPieces: vi.fn((diff) => {
      for (const [key, piece] of diff) {
        if (piece) {
          pieces.set(key, piece);
        } else {
          pieces.delete(key);
        }
      }
    }),
  };
}

/** @param {Record<string, string[]>} dests */
const game = (dests, promotion = false) => ({
  legalMoves: () => new Map(Object.entries(dests)),
  isPromotion: () => promotion,
});

describe('createPremoveQueue (#139)', () => {
  it("takes Chessground's premove, moves the piece and draws an arrow", () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    expect(ground.cancelPremove).toHaveBeenCalled();
    expect(ground.state.pieces.has('e4')).toBe(true);
    expect(ground.state.pieces.has('e2')).toBe(false);
    expect(ground.setAutoShapes).toHaveBeenLastCalledWith([
      { orig: 'e2', dest: 'e4', brush: 'paleGrey' },
    ]);
  });

  it('queues several in a row, each from where the last one left the piece', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    queue.add('e4', 'e5');
    queue.add('g1', 'f3');
    expect(queue.size).toBe(3);
    expect(ground.state.pieces.has('e5')).toBe(true);
    expect(queue.next(game({ e2: ['e3', 'e4'] }))).toEqual({ from: 'e2', to: 'e4', promotion: '' });
    expect(queue.next(game({ e4: ['e5'] }))).toEqual({ from: 'e4', to: 'e5', promotion: '' });
    expect(queue.size).toBe(1);
  });

  it('drops the whole queue when the next move is no longer legal', () => {
    const queue = createPremoveQueue(fakeGround());
    queue.add('e2', 'e4');
    queue.add('e4', 'e5');
    expect(queue.next(game({ e2: ['e3'] }))).toBeNull(); // e4 is blocked now
    expect(queue.size).toBe(0);
  });

  it('promotes a premove onto the last rank to a queen', () => {
    const queue = createPremoveQueue(fakeGround());
    queue.add('e2', 'e4');
    expect(queue.next(game({ e2: ['e4'] }, true))?.promotion).toBe('q');
  });

  it(`keeps at most ${MAX_PREMOVES}`, () => {
    const queue = createPremoveQueue(fakeGround());
    for (let i = 0; i < MAX_PREMOVES + 3; i += 1) {
      queue.add('g1', 'f3');
    }
    expect(queue.size).toBe(MAX_PREMOVES);
  });

  it('puts the queued pieces back after a redraw, and clears', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    ground.state.pieces.set('e2', { role: 'pawn', color: 'white' }); // the board redrew the real position
    ground.state.pieces.delete('e4');
    queue.redraw();
    expect(ground.state.pieces.has('e4')).toBe(true);
    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.next(game({ e2: ['e4'] }))).toBeNull();
  });
});
