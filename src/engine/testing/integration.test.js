/**
 * Game-level integration tests (#51). Unit tests and perft check pieces in isolation; these play
 * whole games through the public API in src/engine/index.js, the same way the UI and AT layers
 * use it. Every failure message names the position (FEN) and the move, so bugs are easy to
 * reproduce.
 */
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { createStockfishBot } from '../../bot/stockfish.js';
import { nodeTransport } from '../../bot/testing/nodeTransport.js';
import {
  GameStatetoFEN,
  applyMove,
  createGame,
  getGameStatus,
  legalMoves,
  replayMoves,
} from '../index.js';

/** @param {string} moves space-separated UCI moves */
const ucis = (moves) => moves.split(' ');

describe('known games replayed with replayMoves', () => {
  // Expected FENs and results were checked against chess.js.
  const games = [
    {
      name: "Fool's Mate (Black mates)",
      moves: 'f2f3 e7e5 g2g4 d8h4',
      fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
      status: { status: 'checkmate', winner: 'b', drawReason: null },
    },
    {
      name: "Scholar's Mate (White mates)",
      moves: 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6 h5f7',
      fen: 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4',
      status: { status: 'checkmate', winner: 'w', drawReason: null },
    },
    {
      name: "Sam Loyd's 10-move stalemate",
      moves:
        'e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6 c8e6',
      fen: '5bnr/4p1pq/4Qpkr/7p/7P/4P3/PPPP1PP1/RNB1KBNR b KQ - 2 10',
      status: { status: 'stalemate', winner: null, drawReason: 'stalemate' },
    },
    {
      name: 'threefold repetition (knights out and back twice)',
      moves: 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8',
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 8 5',
      status: { status: 'draw', winner: null, drawReason: 'threefold-repetition' },
    },
    {
      name: 'en passant, a capturing promotion and castling',
      moves: 'e2e4 g8f6 e4e5 d7d5 e5d6 e7e6 d6c7 b8c6 c7d8q e8d8 g1f3 f8e7 f1e2 h8f8 e1g1',
      fen: 'r1bk1r2/pp2bppp/2n1pn2/8/8/5N2/PPPPBPPP/RNBQ1RK1 b - - 5 8',
      status: { status: 'active', winner: null, drawReason: null },
    },
  ];

  it.each(games)('$name', ({ moves, fen, status }) => {
    const replay = replayMoves(ucis(moves));
    expect(replay.ok, replay.ok ? '' : replay.error).toBe(true);
    if (!replay.ok) {
      return;
    }
    expect(GameStatetoFEN(replay.value), moves).toBe(fen);
    expect(getGameStatus(replay.value), moves).toEqual(status);
  });

  it('rejects a move after the game ended', () => {
    const replay = replayMoves(ucis('f2f3 e7e5 g2g4 d8h4 a2a3'));
    expect(replay).toMatchObject({ ok: false });
  });
});

// Stockfish thinks for a fixed time, not a fixed depth, and is given only the current position
// (no earlier moves), so on a busy machine it can now and then repeat a position three times
// instead of mating, which our engine rightly calls a draw. These tests retry up to twice for
// that; a real engine bug fails every try.
describe('Stockfish vs. Stockfish', { retry: 2 }, () => {
  const bot = createStockfishBot({ createTransport: nodeTransport });
  const level = { skill: 20, movetime: 100 }; // short games, with enough time to find the mate

  /**
   * The bot plays both sides from `fen`; every move goes through applyMove until
   * getGameStatus reports the game is over. Starts from endgames so games stay short.
   *
   * @param {string} fen
   */
  async function playOut(fen) {
    let state = createGame(fen);
    for (let ply = 0; state.status === 'active'; ply++) {
      expect(ply, `still active after 300 plies at ${GameStatetoFEN(state)}`).toBeLessThan(300);
      const position = GameStatetoFEN(state);
      const uci = await bot.getBotMove(position, level);
      expect(legalMoves(state), `${position}: bot played ${uci}`).toContain(uci);
      const result = applyMove(state, uci);
      expect(result.ok, `${position}: ${uci}`).toBe(true);
      if (!result.ok) {
        break;
      }
      state = result.value;
    }
    return getGameStatus(state);
  }

  it('plays a queen-vs-king endgame to checkmate', async () => {
    await expect(playOut('8/8/8/4k3/8/8/8/3QK3 w - - 0 1')).resolves.toEqual({
      status: 'checkmate',
      winner: 'w',
      drawReason: null,
    });
  }, 30_000);

  it('plays a drawn king-and-pawn endgame to a draw', async () => {
    const status = await playOut('8/8/8/8/8/4k3/4P3/4K3 w - - 0 1');
    expect(status.status).toBe('draw');
  }, 30_000);
});

describe('random games compared with chess.js', () => {
  /** Small seeded generator, so a failing game can be replayed exactly. */
  function random(seed) {
    return () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);
  }

  /**
   * chess.js as a reference player. Its public moves({ verbose: true }) and move() build a FEN
   * for every candidate move and made this test take minutes, so this uses three of its internal
   * methods instead (chess.js is pinned to 1.4.0 and is a dev dependency only). If an upgrade
   * renames them, these tests fail loudly rather than pass silently.
   */
  function reference() {
    const chess = /** @type {any} */ (new Chess());
    const square = (/** @type {number} */ index) => 'abcdefgh'[index & 15] + (8 - (index >> 4));
    let moves = [];
    return {
      fen: () => chess.fen(),
      /** Legal moves as UCI; also remembered for play(). */
      moves() {
        moves = chess._moves({ legal: true });
        return moves.map((move) => square(move.from) + square(move.to) + (move.promotion ?? ''));
      },
      /** Our status shape, from the move list just generated. */
      status() {
        if (moves.length === 0) {
          return chess.isCheck()
            ? { status: 'checkmate', winner: chess.turn() === 'w' ? 'b' : 'w' }
            : { status: 'stalemate', winner: null };
        }
        if (chess.isInsufficientMaterial()) {
          return { status: 'draw', drawReason: 'insufficient-material' };
        }
        if (chess.isThreefoldRepetition()) {
          return { status: 'draw', drawReason: 'threefold-repetition' };
        }
        if (chess.isDrawByFiftyMoves()) {
          return { status: 'draw', drawReason: 'fifty-move-rule' };
        }
        return { status: 'active', winner: null, drawReason: null };
      },
      /** Plays the move at `index` of the last moves() list, as move() would. */
      play(/** @type {number} */ index) {
        chess._makeMove(moves[index]);
        chess._incPositionCount();
      },
    };
  }

  /**
   * Our FEN always names the en passant square after a two-square pawn push; chess.js only does
   * when a capture there is legal. Both are valid FEN, so compare every other field exactly and
   * the square only when chess.js has one. Returns chess.js's FEN when they agree.
   *
   * @param {string} ours
   * @param {string} theirs
   */
  function sameFen(ours, theirs) {
    const [a, b] = [ours.split(' '), theirs.split(' ')];
    const epMatches = b[3] === '-' || a[3] === b[3];
    return epMatches && [0, 1, 2, 4, 5].every((field) => a[field] === b[field]) ? theirs : ours;
  }

  it('matches chess.js on legal moves, FEN and status in every position of 200 random games', () => {
    const next = random(51);
    const endings = {};
    for (let game = 0; game < 200; game++) {
      const chess = reference();
      let state = createGame();
      let lastMove = 'start';
      for (let ply = 0; ; ply++) {
        const fen = chess.fen();
        const where = `game ${game}, after ${lastMove}: ${fen}`;
        const theirs = chess.moves();
        // `expect` runs only on a mismatch: calling it ~38,000 times made this test slow.
        const ourFen = sameFen(GameStatetoFEN(state), fen);
        if (ourFen !== fen) {
          expect(ourFen, where).toBe(fen);
        }
        const status = chess.status();
        const ourStatus = getGameStatus(state);
        if (Object.entries(status).some(([key, value]) => ourStatus[key] !== value)) {
          expect(ourStatus, where).toMatchObject(status);
        }
        if (status.status !== 'active' || ply === 200) {
          endings[status.drawReason ?? status.status] =
            (endings[status.drawReason ?? status.status] ?? 0) + 1;
          break;
        }
        const ours = [...legalMoves(state)].sort();
        const sorted = [...theirs].sort();
        if (ours.join() !== sorted.join()) {
          expect(ours, where).toEqual(sorted);
        }

        const index = Math.floor(next() * theirs.length);
        lastMove = theirs[index];
        const result = applyMove(state, lastMove);
        if (!result.ok) {
          expect.fail(`${where}: ${lastMove}: ${result.error}`);
        }
        state = result.value;
        chess.play(index);
      }
    }
    // The random games really reached finished positions, not just the opening.
    expect(endings.checkmate, JSON.stringify(endings)).toBeGreaterThan(0);
  }, 30_000);
});
