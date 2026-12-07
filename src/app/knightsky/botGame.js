// @ts-check
import { createStockfishBot } from '../../bot/stockfish.js';
import { appendMove } from '../../engine/index.js';
import { parseUci } from '../board/uci.js';
import { createClock } from '../chessground-demo/clock.js';
import { createGame } from '../chessground-demo/game.js';

const opponent = (color) => (color === 'white' ? 'Black' : 'White');

function snapshot(ctx) {
  const { game, clock, active, thinking, humanColor, level, lastMove, pgn, result } = ctx;
  return { game, clock, active, thinking, humanColor, level, lastMove, pgn, result };
}

function notify(ctx) {
  ctx.onChange(snapshot(ctx));
}

function finish(ctx, message) {
  ctx.active = false;
  ctx.thinking = false;
  ctx.result = message;
  ctx.clock.stop();
  notify(ctx);
}

function checkTime(ctx) {
  const flagged = ctx.clock.flagged();
  if (ctx.active && flagged) {
    finish(ctx, `${opponent(flagged)} wins on time.`);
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
  const status = ctx.game.status();
  if (status.status !== 'active') {
    finish(
      ctx,
      status.status === 'checkmate'
        ? `Checkmate. ${status.winner} wins.`
        : `Draw${status.drawReason ? `: ${status.drawReason}` : ''}.`,
    );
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
        finish(ctx, `${opponent(ctx.humanColor)} wins by resignation.`);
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
