// @ts-check
import { createStockfishBot } from '../../bot/stockfish.js';
import { appendMove } from '../../engine/index.js';
import { parseUci } from '../board/uci.js';
import { createClock } from '../chessground-demo/clock.js';
import { createGame } from '../chessground-demo/game.js';
import { describeEnd, statusLine } from '../chessground-demo/gameEnd.js';

function snapshot(ctx) {
  const { game, clock, active, thinking, humanColor, level, lastMove, pgn, result, end } = ctx;
  return { game, clock, active, thinking, humanColor, level, lastMove, pgn, result, end };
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
  if (!next.ok || !ctx.game.move(uci).ok) {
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
    const uci = await ctx.bot.getBotMove(ctx.game.fen(), ctx.level);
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

function start(ctx, color, level) {
  Object.assign(ctx, {
    generation: ctx.generation + 1,
    humanColor: color,
    level,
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
  ctx.clock.reset();
  notify(ctx);
  if (color === 'black') {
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
    level: 'easy',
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
    start: (color, level) => start(ctx, color, level),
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
