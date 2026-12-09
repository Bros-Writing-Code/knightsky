// @ts-check
import { createStockfishBot } from '../../bot/stockfish.js';
import { appendMove } from '../../engine/index.js';
import { parseUci } from '../board/uci.js';
import { botLevel } from '../chessground-demo/botStrength.js';
import { createClock } from '../chessground-demo/clock.js';
import { createGame } from '../chessground-demo/game.js';
import { describeEnd, statusLine } from '../chessground-demo/gameEnd.js';
import { HINT_LEVEL } from '../chessground-demo/hint.js';

function snapshot(ctx) {
  const { game, clock, active, thinking, humanColor, level, elo, lastMove, pgn, result, end, pvp } =
    ctx;
  return {
    game,
    clock,
    active,
    thinking,
    humanColor,
    level,
    elo,
    lastMove,
    pgn,
    result,
    end,
    pvp,
  };
}

function notify(ctx) {
  ctx.onChange(snapshot(ctx));
}

/**
 * Ends the game. The result comes from the shared describeEnd() (#210), the same words as the
 * demo page and its game-over panel; `message` overrides it for an ending that isn't a result.
 */
function finish(ctx, message = '') {
  ctx.active = false;
  ctx.thinking = false;
  const { timeLoser, resignedColor, game } = ctx;
  ctx.end = message ? null : describeEnd({ timeLoser, resignedColor, status: game.status() });
  ctx.result = message || statusLine(ctx.end, game.turn(), game.status());
  ctx.clock.stop();
  notify(ctx);
}

function checkTime(ctx) {
  const flagged = ctx.clock.flagged();
  if (ctx.active && flagged) {
    ctx.timeLoser = flagged;
    finish(ctx);
    return true;
  }
  return false;
}

function play(ctx, uci) {
  if (!ctx.active || checkTime(ctx)) {
    return;
  }
  const next = appendMove(ctx.pgn, uci);
  // The clocks before the move go with it, so undo can put them back (#138).
  if (!next.ok || !ctx.game.move(uci, ctx.clock.snapshot()).ok) {
    notify(ctx);
    ctx.onError('Could not play this move.');
    return;
  }
  ctx.pgn = next.value.pgn;
  const { from, to } = parseUci(uci);
  ctx.lastMove = [from, to];
  if (ctx.game.status().status !== 'active') {
    finish(ctx);
    return;
  }
  ctx.clock.start(ctx.game.turn());
  if (ctx.pvp) {
    ctx.humanColor = ctx.game.turn(); // two players on one device: whoever is to move (#260)
  }
  notify(ctx);
  if (ctx.game.turn() !== ctx.humanColor) {
    void botMove(ctx);
  }
}

async function botMove(ctx) {
  const generation = ctx.generation;
  ctx.thinking = true;
  notify(ctx);
  try {
    ctx.bot ??= createStockfishBot();
    const uci = await ctx.bot.getBotMove(ctx.game.fen(), botLevel(ctx.level, ctx.elo));
    if (generation !== ctx.generation || !ctx.active) {
      return;
    }
    ctx.thinking = false;
    play(ctx, uci);
  } catch {
    if (generation === ctx.generation && ctx.active) {
      finish(ctx, 'Computer could not move. Start a new game.');
      ctx.onError('Computer could not move.');
    }
  }
}

/**
 * How many moves Undo takes back (#138): my move and the computer's reply, or only mine while it
 * is still thinking; never past my first move. 0 when there is nothing to undo.
 */
function undoPlies(ctx) {
  if (!ctx.active) {
    return 0;
  }
  if (ctx.pvp) {
    return ctx.game.moves().length > 0 ? 1 : 0; // the last move, whoever made it (#260)
  }
  const plies = ctx.thinking ? 1 : 2;
  const firstMine = ctx.humanColor === 'white' ? 1 : 2;
  return ctx.game.moves().length - plies >= firstMine - 1 ? plies : 0;
}

function undo(ctx) {
  const plies = undoPlies(ctx);
  if (plies === 0) {
    return;
  }
  ctx.generation += 1; // drops a reply still being worked out
  ctx.thinking = false;
  const times = ctx.game.clocksBefore(plies);
  ctx.game.undo(plies);
  if (times) {
    ctx.clock.restore(times);
  }
  ctx.pgn = '';
  for (const uci of ctx.game.moves()) {
    ctx.pgn = /** @type {{ value: { pgn: string } }} */ (appendMove(ctx.pgn, uci)).value.pgn;
  }
  ctx.lastMove = ctx.game.lastMove();
  if (ctx.pvp) {
    ctx.humanColor = ctx.game.turn();
  }
  ctx.clock.start(ctx.humanColor);
  notify(ctx);
}

/** The computer's best move for me (#152), or null if the position changed meanwhile. */
async function hint(ctx) {
  if (!ctx.active || ctx.thinking || ctx.game.turn() !== ctx.humanColor) {
    return null;
  }
  const { generation } = ctx;
  const fen = ctx.game.fen();
  ctx.bot ??= createStockfishBot();
  const uci = await ctx.bot.getBotMove(fen, HINT_LEVEL);
  // Only for the same game, still going on (not lost on time meanwhile), in the same position.
  return generation === ctx.generation && ctx.active && ctx.game.fen() === fen ? uci : null;
}

/**
 * @param {any} ctx
 * @param {'white' | 'black'} color
 * @param {string} level - 'easy' … 'max', or 'elo' for a custom strength (#141).
 * @param {{ elo?: number, timeControl?: { initialSeconds: number, incrementSeconds: number },
 *   pvp?: boolean }} [options] - pvp: two players on one device, no computer (#260).
 */
function start(ctx, color, level, options = {}) {
  const { elo, timeControl, pvp = false } = options;
  Object.assign(ctx, {
    generation: ctx.generation + 1,
    humanColor: pvp ? 'white' : color,
    pvp,
    level,
    elo,
    game: createGame(),
    active: true,
    thinking: false,
    pgn: '',
    lastMove: undefined,
    result: '',
    end: null,
    timeLoser: null,
    resignedColor: null,
  });
  ctx.clock.reset(timeControl);
  notify(ctx);
  if (!pvp && color === 'black') {
    void botMove(ctx);
  }
}

/** Creates a local game using the demo's game, clock and Stockfish adapter. */
export function createBotGame({ onChange, onError, onTick }) {
  const ctx = {
    onChange,
    onError,
    onTick,
    game: createGame(),
    clock: createClock({ initialSeconds: 600, now: () => Date.now() }),
    bot: undefined,
    generation: 0,
    active: false,
    thinking: false,
    humanColor: 'white',
    /** Two players on one device (#260): no computer, and the side to move plays. */
    pvp: false,
    level: 'easy',
    /** @type {number | undefined} */
    elo: undefined,
    lastMove: undefined,
    pgn: '',
    result: '',
    /** @type {import('../chessground-demo/gameEnd.js').GameEnd | null} How it ended, for the panel. */
    end: null,
    /** @type {'white' | 'black' | null} */
    timeLoser: null,
    /** @type {string | null} */
    resignedColor: null,
  };
  return {
    start: (color, level, options) => start(ctx, color, level, options),
    undo: () => undo(ctx),
    canUndo: () => undoPlies(ctx) > 0,
    hint: () => hint(ctx),
    move(uci) {
      if (ctx.active && !ctx.thinking && ctx.game.turn() === ctx.humanColor) {
        play(ctx, uci);
      }
    },
    resign() {
      if (ctx.active) {
        ctx.generation += 1;
        ctx.resignedColor = ctx.humanColor;
        finish(ctx);
      }
    },
    tick() {
      if (ctx.active && !checkTime(ctx)) {
        ctx.onTick(snapshot(ctx));
      }
    },
    snapshot: () => snapshot(ctx),
  };
}
