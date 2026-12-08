import { describe, it, expect } from 'vitest';
import { replayPGN } from '../../../engine/index.js';
import { capturedSummary } from '../../board/material.js';
import { createGame, loadGame } from '../game.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
const STALEMATE_FEN = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
const INSUFFICIENT_FEN = '8/8/8/8/8/5k2/8/5K2 w - - 0 1';
const FIFTY_MOVE_FEN = 'k7/8/8/8/8/8/8/K6R w - - 100 80';
const PROMOTION_FEN = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
const BLACK_PROMOTION_FEN = '7k/8/8/8/8/8/p7/4K3 b - - 0 1';
const CAPTURE_PROMOTION_FEN = 'r6k/1P6/8/8/8/8/8/7K w - - 0 1';

const FOOLS_MATE = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
const KNIGHT_SHUFFLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
const CHECK_NOT_MATE = ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7'];

function playAll(game, moves) {
  moves.forEach((uci) => game.move(uci));
}

describe('createGame', () => {
  it('has 20 legal moves at the start', () => {
    const game = createGame();
    const moveCount = [...game.legalMoves().values()].flat().length;
    expect(moveCount).toBe(20);
    expect(game.legalMoves().get('e2')).toEqual(['e3', 'e4']);
    expect(game.turn()).toBe('white');
  });

  it('updates the FEN after a legal move', () => {
    const game = createGame();
    const result = game.move('e2e4');
    expect(result.ok).toBe(true);
    expect(result.value).toBe(game.fen());
    expect(game.fen().split(' ')[0]).toBe(AFTER_E4_PLACEMENT);
    expect(game.turn()).toBe('black');
  });

  it('rejects an illegal move and changes nothing', () => {
    const game = createGame();
    const result = game.move('e2e5');
    expect(result.ok).toBe(false);
    expect(result.error).toEqual(expect.any(String));
    expect(game.fen()).toBe(START_FEN);
  });

  it('promotes to a queen when no letter is given', () => {
    const game = createGame(PROMOTION_FEN);
    game.move('a7a8');
    expect(game.fen().startsWith('Q7/')).toBe(true);
  });

  it('detects a promotion move', () => {
    const game = createGame(PROMOTION_FEN);
    expect(game.isPromotion('a7', 'a8')).toBe(true);
    expect(game.isPromotion('a1', 'a2')).toBe(false);
  });

  it.each([
    ['a7a8r', 'R7/'],
    ['a7a8b', 'B7/'],
    ['a7a8n', 'N7/'],
  ])('underpromotes with %s', (uci, expectedStart) => {
    const game = createGame(PROMOTION_FEN);
    expect(game.move(uci).ok).toBe(true);
    expect(game.fen().startsWith(expectedStart)).toBe(true);
  });

  it('promotes a black pawn to a knight', () => {
    const game = createGame(BLACK_PROMOTION_FEN);
    expect(game.isPromotion('a2', 'a1')).toBe(true);
    expect(game.move('a2a1n').ok).toBe(true);
    expect(game.fen().split(' ')[0]).toBe('7k/8/8/8/8/8/8/n3K3');
  });

  it('promotes by capturing', () => {
    const game = createGame(CAPTURE_PROMOTION_FEN);
    expect(game.move('b7a8n').ok).toBe(true);
    expect(game.fen().startsWith('N6k/')).toBe(true);
  });

  it('lists each promotion square once', () => {
    const game = createGame(PROMOTION_FEN);
    expect(game.legalMoves().get('a7')).toEqual(['a8']);
  });

  it('reports an active game', () => {
    expect(createGame().status()).toEqual({
      status: 'active',
      winner: null,
      drawReason: null,
      inCheck: false,
    });
  });

  it('reports check without ending the game', () => {
    const game = createGame();
    playAll(game, CHECK_NOT_MATE);
    expect(game.status()).toEqual({
      status: 'active',
      winner: null,
      drawReason: null,
      inCheck: true,
    });
  });

  it('reports checkmate with the winner', () => {
    const game = createGame();
    playAll(game, FOOLS_MATE);
    expect(game.status()).toEqual({
      status: 'checkmate',
      winner: 'black',
      drawReason: null,
      inCheck: true,
    });
  });

  it('reports stalemate', () => {
    expect(createGame(STALEMATE_FEN).status()).toEqual({
      status: 'stalemate',
      winner: null,
      drawReason: 'stalemate',
      inCheck: false,
    });
  });

  it('reports a draw by insufficient material', () => {
    expect(createGame(INSUFFICIENT_FEN).status()).toEqual({
      status: 'draw',
      winner: null,
      drawReason: 'insufficient-material',
      inCheck: false,
    });
  });

  it('reports a draw by the fifty-move rule', () => {
    expect(createGame(FIFTY_MOVE_FEN).status()).toEqual({
      status: 'draw',
      winner: null,
      drawReason: 'fifty-move-rule',
      inCheck: false,
    });
  });

  it('reports a draw by threefold repetition', () => {
    const game = createGame();
    playAll(game, KNIGHT_SHUFFLE);
    expect(game.status()).toEqual({
      status: 'draw',
      winner: null,
      drawReason: 'threefold-repetition',
      inCheck: false,
    });
  });

  describe('undo', () => {
    it('takes back moves to the exact earlier position', () => {
      const game = createGame();
      playAll(game, ['e2e4', 'e7e5', 'g1f3']);
      expect(game.moves().length).toBe(3);
      expect(game.undo(2)).toBe(true);
      expect(game.fen().split(' ')[0]).toBe(AFTER_E4_PLACEMENT);
      expect(game.turn()).toBe('black');
      expect(game.moves().length).toBe(1);
      expect(game.lastMove()).toEqual(['e2', 'e4']);
      expect(game.moves()).toEqual(['e2e4']);
    });

    it('refuses to take back more moves than were played', () => {
      const game = createGame();
      game.move('e2e4');
      expect(game.undo(2)).toBe(false);
      expect(game.moves().length).toBe(1);
      expect(game.undo(0)).toBe(false);
    });

    it('reopens a finished game', () => {
      const game = createGame();
      playAll(game, FOOLS_MATE);
      expect(game.status().status).toBe('checkmate');
      game.undo();
      expect(game.status().status).toBe('active');
      expect(game.lastMove()).toEqual(['g2', 'g4']);
    });

    it('keeps both clocks before each move, for undoing one move (#194)', () => {
      const game = createGame();
      game.move('e2e4', { white: 60000, black: 60000 });
      game.move('e7e5', { white: 58000, black: 60000 });
      expect(game.clocksBefore(1)).toEqual({ white: 58000, black: 60000 });
      game.undo(1);
      expect(game.moves()).toEqual(['e2e4']);
      expect(game.clocksBefore(1)).toEqual({ white: 60000, black: 60000 });
    });

    it('gives the clocks before the earlier move when undoing two (#194)', () => {
      const game = createGame();
      game.move('e2e4', { white: 60000, black: 60000 });
      game.move('e7e5', { white: 58000, black: 60000 });
      game.move('g1f3', { white: 58000, black: 57000 });
      expect(game.clocksBefore(2)).toEqual({ white: 58000, black: 60000 });
      game.undo(2);
      expect(game.moves()).toEqual(['e2e4']);
    });

    it('has no clock times for moves played without them, or past the start', () => {
      const game = createGame();
      game.move('e2e4');
      expect(game.clocksBefore(1)).toBeUndefined();
      expect(game.clocksBefore(2)).toBeUndefined();
    });

    it('forgets undone positions for threefold repetition', () => {
      const game = createGame();
      playAll(game, KNIGHT_SHUFFLE.slice(0, 7));
      game.undo(4);
      playAll(game, KNIGHT_SHUFFLE.slice(3, 7));
      // Same moves again: still only the second repetition, so the game goes on.
      expect(game.status().status).toBe('active');
    });
  });

  describe('lastSan', () => {
    it('gives the last move in SAN, for its sound (#195)', () => {
      const game = createGame();
      expect(game.lastSan()).toBeUndefined();
      playAll(game, FOOLS_MATE);
      expect(game.lastSan()).toBe('Qh4#');
      game.undo();
      expect(game.lastSan()).toBe('g4');
    });

    it('writes castling, captures and promotions', () => {
      const castle = createGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      castle.move('e1c1');
      expect(castle.lastSan()).toBe('O-O-O');
      const promote = createGame('1r5k/P7/8/8/8/8/8/K7 w - - 0 1');
      promote.move('a7b8');
      expect(promote.lastSan()).toBe('axb8=Q+');
    });
  });

  describe('whyNoMoves', () => {
    it('explains a pinned piece and a piece that cannot help with check', () => {
      expect(createGame('4k3/8/8/8/1b6/8/3N4/4K3 w - - 0 1').whyNoMoves('d2')).toBe('pinned');
      expect(createGame('4r1k1/8/8/8/8/8/8/N3K3 w - - 0 1').whyNoMoves('a1')).toBe('check');
      expect(createGame().whyNoMoves('e2')).toBeNull();
    });
  });

  describe('pgn', () => {
    it('writes the moves in SAN with move numbers and the result', () => {
      const game = createGame();
      playAll(game, FOOLS_MATE);
      expect(game.pgn('0-1')).toBe('1. f3 e5 2. g4 Qh4# 0-1');
      expect(createGame().pgn()).toBe('*');
    });

    it('starts with the Seven Tag Roster when the players are given, and reads back', () => {
      const game = createGame();
      playAll(game, FOOLS_MATE);
      const players = { white: 'You', black: 'Stockfish ≈1800', date: new Date(2026, 11, 7) };
      const pgn = game.pgn('0-1', players);
      expect(pgn).toBe(
        [
          '[Event "Casual game"]',
          '[Site "KnightSky"]',
          '[Date "2026.12.07"]',
          '[Round "-"]',
          '[White "You"]',
          '[Black "Stockfish ≈1800"]',
          '[Result "0-1"]',
          '',
          '1. f3 e5 2. g4 Qh4# 0-1',
        ].join('\n'),
      );
      const readBack = replayPGN(pgn);
      expect(readBack.ok && readBack.value.status).toBe('checkmate');
    });
  });

  it('keeps one state per move, and drops them on undo', () => {
    const game = createGame();
    playAll(game, ['e2e4', 'e7e5']);
    expect(game.states()).toHaveLength(3);
    game.undo(1);
    expect(game.states()).toHaveLength(2);
    expect(game.states().at(-1)?.currentTurn).toBe('b');
  });
});

describe('loadGame', () => {
  it('rebuilds a game from PGN, with its last move', () => {
    const game = loadGame('1. e4 e5 2. Nf3');
    expect(game.turn()).toBe('black');
    expect(game.lastMove()).toEqual(['g1', 'f3']);
    expect(loadGame('').lastMove()).toBeUndefined();
  });

  it('lists the moves loaded from PGN, so an online game shows its opening', () => {
    expect(loadGame('1. e4 e5 2. Nf3').moves()).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  it('has the same history as a game played here (#193)', () => {
    const game = loadGame('1. e4 d5 2. exd5 Qxd5');
    expect(game.states()).toHaveLength(5);
    expect(capturedSummary(game.states())).toEqual({
      white: { pieces: '♟', plus: 0 },
      black: { pieces: '♙', plus: 0 },
    });
    expect(game.pgn('*')).toBe('1. e4 d5 2. exd5 Qxd5 *');
    expect(game.undo(2)).toBe(true); // the history is there, though online games keep undo off
    expect(game.moves()).toEqual(['e2e4', 'd7d5']);
  });

  it('throws on a PGN that does not replay', () => {
    expect(() => loadGame('1. e5')).toThrow();
  });
});
