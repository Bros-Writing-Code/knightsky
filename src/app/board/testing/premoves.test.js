import { describe, expect, it, vi } from 'vitest';
import { MAX_PREMOVES, castlingMove, createPremoveQueue, makeMove } from '../premoves.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
/** White can castle short: f1 and g1 are empty. */
const READY = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQK2R';

/** A stand-in Chessground board, starting from a FEN. */
function fakeGround(fen = START) {
  const pieces = new Map();
  const ranks = fen.split('/');
  ranks.forEach((rank, i) => {
    let file = 0;
    for (const char of rank) {
      if (/\d/.test(char)) {
        file += Number(char);
        continue;
      }
      const role = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[
        char.toLowerCase()
      ];
      const color = char === char.toUpperCase() ? 'white' : 'black';
      pieces.set('abcdefgh'[file] + (8 - i), { role, color });
      file += 1;
    }
  });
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
  it("takes Chessground's premove, moves only that piece and draws an arrow", () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    expect(ground.cancelPremove).toHaveBeenCalled();
    expect([...ground.setPieces.mock.calls[0][0].keys()].sort()).toEqual(['e2', 'e4']);
    expect(ground.state.pieces.get('e4')).toEqual({ role: 'pawn', color: 'white' });
    expect(ground.setAutoShapes).toHaveBeenLastCalledWith([
      { orig: 'e2', dest: 'e4', brush: 'paleGrey' },
    ]);
  });

  it('queues several in a row, each from where the last one left the piece', () => {
    const queue = createPremoveQueue(fakeGround());
    queue.add('e2', 'e4');
    queue.add('e4', 'e5');
    queue.add('g1', 'f3');
    expect(queue.size).toBe(3);
    expect(queue.next(game({ e2: ['e3', 'e4'] }))).toEqual({ from: 'e2', to: 'e4', promotion: '' });
    expect(queue.next(game({ e4: ['e5'] }))).toEqual({ from: 'e4', to: 'e5', promotion: '' });
    expect(queue.size).toBe(1);
  });

  it('shows the real position with the queued moves made on it, so a redraw keeps them still', () => {
    const queue = createPremoveQueue(fakeGround());
    queue.add('e2', 'e4');
    queue.add('g1', 'f3');
    // The opponent moved meanwhile; the queued pieces stay where they were shown.
    const real = 'rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR';
    expect(queue.fen(real)).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R');
    expect(queue.fen(START, [{ from: 'd2', to: 'd4' }])).toContain('3PP3');
  });

  it('castles a queued king with its rook, also when the premove lands on the rook (#139)', () => {
    const ground = fakeGround(READY);
    const queue = createPremoveQueue(ground);
    queue.add('e1', 'h1'); // Chessground's castling premove onto the rook
    expect(ground.state.pieces.get('g1')?.role).toBe('king');
    expect(ground.state.pieces.get('f1')?.role).toBe('rook');
    expect(ground.state.pieces.has('h1')).toBe(false);
    expect(queue.next(game({ e1: ['f1', 'g1'] }))).toEqual({ from: 'e1', to: 'g1', promotion: '' });
  });

  it('drops the whole queue and its arrows when the next move is no longer legal', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    queue.add('e4', 'e5');
    expect(queue.next(game({ e2: ['e3'] }))).toBeNull();
    expect(queue.size).toBe(0);
    expect(ground.setAutoShapes).toHaveBeenLastCalledWith([]);
  });

  it('removes the last arrow when the last queued move is played', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    queue.next(game({ e2: ['e4'] }));
    expect(ground.setAutoShapes).toHaveBeenLastCalledWith([]);
  });

  it('clears the queue and its arrows, e.g. for a new game', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.add('e2', 'e4');
    queue.clear();
    expect(queue.size).toBe(0);
    expect(ground.setAutoShapes).toHaveBeenLastCalledWith([]);
    expect(queue.fen(START)).toBe(START);
  });

  it('leaves other arrows (a hint) alone when nothing is queued', () => {
    const ground = fakeGround();
    const queue = createPremoveQueue(ground);
    queue.drawArrows();
    queue.clear();
    expect(ground.setAutoShapes).not.toHaveBeenCalled();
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
});

describe('makeMove and castlingMove', () => {
  it('shows a pawn reaching the last rank as a queen', () => {
    const pieces = new Map([['a7', { role: 'pawn', color: 'white' }]]);
    makeMove(pieces, { from: 'a7', to: 'a8' });
    expect(pieces.get('a8')).toEqual({ role: 'queen', color: 'white' });
  });

  it('castles long, and leaves other king moves alone', () => {
    const pieces = new Map([
      ['e8', { role: 'king', color: 'black' }],
      ['a8', { role: 'rook', color: 'black' }],
    ]);
    expect(castlingMove(pieces, { from: 'e8', to: 'a8' })).toEqual({ from: 'e8', to: 'c8' });
    expect(castlingMove(pieces, { from: 'e8', to: 'e7' })).toEqual({ from: 'e8', to: 'e7' });
    makeMove(pieces, { from: 'e8', to: 'c8' });
    expect(pieces.get('c8')?.role).toBe('king');
    expect(pieces.get('d8')?.role).toBe('rook');
  });
});
