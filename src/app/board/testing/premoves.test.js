import { read, write } from '@lichess-org/chessground/fen';
import { describe, expect, it, vi } from 'vitest';
import { loadGame } from '../../chessground-demo/game.js';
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

/** The board part of a game's FEN, for a fake board in that position. */
const boardOf = (game) => game.fen().split(' ')[0];

describe('edge cases with the real game (#139)', () => {
  it('promotes a queued pawn capture onto the last rank to a queen', () => {
    const game = loadGame('1. a4 h5 2. a5 h4 3. a6 h3 4. axb7');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    queue.add('b7', 'a8'); // queued while Black thinks
    game.move('h3g2');
    const next = queue.next(game);
    expect(next).toEqual({ from: 'b7', to: 'a8', promotion: 'q' });
    game.move(next.from + next.to + next.promotion);
    expect(boardOf(game).startsWith('Q')).toBe(true);
  });

  it('plays a queued en passant and shows the passed pawn taken at once', () => {
    const game = loadGame('1. e4 a6 2. e5');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    queue.add('e5', 'd6');
    game.move('d7d5');
    const next = queue.next(game);
    expect(next).toEqual({ from: 'e5', to: 'd6', promotion: '' });
    const shown = queue.fen(boardOf(game), [next]);
    game.move('e5d6');
    expect(shown).toBe(boardOf(game)); // no flash of the d5 pawn before the move is played
  });

  it('drops a queued en passant when the pawn beside it never came', () => {
    const game = loadGame('1. e4 a6 2. e5');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    queue.add('e5', 'd6');
    queue.add('d6', 'd7');
    game.move('a6a5');
    expect(queue.next(game)).toBeNull();
    expect(queue.size).toBe(0);
  });

  it('drops a queued capture when the piece it targets moves away', () => {
    const game = loadGame('1. e4 d5');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    game.move('b1c3');
    queue.add('e4', 'd5');
    game.move('d5d4');
    expect(queue.next(game)).toBeNull();
  });

  it('drops the queue when the queued piece is captured', () => {
    const game = loadGame('1. e4 d5');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    game.move('b1c3');
    queue.add('e4', 'e5');
    game.move('d5e4');
    expect(queue.next(game)).toBeNull();
  });

  it('drops a queued move that would leave my king in check', () => {
    const game = loadGame('1. e4 e5 2. d4');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    queue.add('d4', 'd5'); // legal now, but not once Black gives check
    game.move('f8b4'); // check: only moves that answer it are legal
    expect(queue.next(game)).toBeNull();
  });

  it('castles for real only while castling is still allowed', () => {
    const game = loadGame('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
    const queue = createPremoveQueue(fakeGround(boardOf(game)));
    game.move('e1e2');
    game.move('g8f6');
    game.move('e2e1');
    queue.add('e1', 'h1'); // the king has moved, so this can't castle
    game.move('f6g4');
    expect(queue.next(game)).toBeNull();
  });
});

describe('every move of many random games (#139)', () => {
  /** A small seeded random generator, so any failure can be replayed. */
  function random(seed) {
    let s = seed;
    return () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
  }

  /** What kind of move it is, from the pieces before it. */
  function kind(pieces, { from, to }) {
    const piece = pieces.get(from);
    const sideways = from[0] !== to[0];
    if (
      piece?.role === 'king' &&
      (Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2 ||
        pieces.get(to)?.color === piece.color)
    ) {
      return 'castle';
    }
    if (piece?.role === 'pawn' && sideways && !pieces.has(to)) {
      return 'enPassant';
    }
    if (piece?.role === 'pawn' && (to[1] === '8' || to[1] === '1')) {
      return 'promotion';
    }
    return 'plain';
  }

  it('shows every queued move exactly as the engine plays it', () => {
    const rand = random(139);
    const seen = { moves: 0, castles: 0, enPassants: 0, promotions: 0 };
    for (let g = 0; g < 80; g += 1) {
      const game = loadGame('');
      for (let ply = 0; ply < 150; ply += 1) {
        const moves = [...game.legalMoves()].flatMap(([from, tos]) =>
          tos.map((to) => ({ from, to })),
        );
        if (moves.length === 0) {
          break; // mate or stalemate
        }
        const before = boardOf(game);
        const pieces = read(before);
        // Like an engine that loves the rare moves: castling, en passant and promotion are
        // picked often whenever they are legal, so each is checked many times.
        const rare = moves.filter((m) => kind(pieces, m) !== 'plain');
        const pool = rare.length > 0 && rand() < 0.7 ? rare : moves;
        const { from, to } = pool[Math.floor(rand() * pool.length)];
        const moving = pieces.get(from);
        const ground = fakeGround(before);
        const queue = createPremoveQueue(ground);

        queue.add(from, to); // queued, then it becomes my turn
        const taken = queue.next(game);
        const where = `${before} ${from}${to}`;
        expect(taken, where).not.toBeNull();
        game.move(taken.from + taken.to + taken.promotion);
        const after = boardOf(game);

        expect(write(ground.state.pieces), where).toBe(after); // what queuing it showed
        expect(queue.fen(before, [taken]), where).toBe(after); // what playing it shows

        seen.moves += 1;
        seen.castles += Number(
          moving.role === 'king' && Math.abs(from.charCodeAt(0) - taken.to.charCodeAt(0)) === 2,
        );
        seen.enPassants += Number(moving.role === 'pawn' && from[0] !== to[0] && !pieces.has(to));
        seen.promotions += Number(taken.promotion === 'q');
      }
    }
    console.log('random games checked:', seen);
    // The rare moves really came up, so they were checked too.
    expect(seen.moves).toBeGreaterThan(8000);
    expect(seen.castles).toBeGreaterThan(20);
    expect(seen.enPassants).toBeGreaterThan(20);
    expect(seen.promotions).toBeGreaterThan(20);
  });
});
