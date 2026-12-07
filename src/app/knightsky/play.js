import { createBoard } from './board.js';
import { createBotGame } from './botGame.js';
import { renderMoveList } from './moveList.js';
import { mountOnlinePage } from './onlinePage.js';
import './play.css';

const el = (id) => document.getElementById(id);
const isBot = new URLSearchParams(location.search).get('mode') === 'bot';
let controller;
let onlinePage;
let gameVersion = 0;
const dialog = el('promotion-dialog');
const ground = createBoard(el('board'), {
  viewOnly: false,
  onMove,
});
el('flip-board').addEventListener('click', () => ground.toggleOrientation());

function time(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function render(state) {
  const { game, clock, active, thinking, humanColor, level, lastMove, pgn, result } = state;
  if (!active && dialog.open) {
    dialog.close();
  }
  ground.set({
    fen: game.fen(),
    turnColor: game.turn(),
    check: game.status().inCheck,
    lastMove,
    movable: {
      color: active && !thinking && game.turn() === humanColor ? humanColor : undefined,
      dests: game.legalMoves(),
    },
  });
  el('game-status').textContent =
    result ||
    (thinking ? 'Computer is thinking…' : active ? 'Your move' : 'Choose settings to start.');
  el('opponent-name').textContent = 'Computer';
  el('opponent-detail').textContent = `${level} · ${humanColor === 'white' ? 'Black' : 'White'}`;
  el('player-detail').textContent = humanColor === 'white' ? 'White' : 'Black';
  el('opponent-status').textContent = time(
    clock.remaining(humanColor === 'white' ? 'black' : 'white'),
  );
  el('player-status').textContent = time(clock.remaining(humanColor));
  el('resign').disabled = !active;
  renderMoveList(el('move-list'), el('moves-empty'), pgn);
}
async function onMove(from, to) {
  if (!isBot) {
    await onlinePage?.move(from, to);
    return;
  }
  const state = controller.snapshot();
  if (!state.active || state.thinking) {
    render(state);
    return;
  }
  let promotion = '';
  if (state.game.isPromotion(from, to)) {
    const version = gameVersion;
    dialog.returnValue = '';
    promotion = await new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
      dialog.showModal();
    });
    if (!promotion || version !== gameVersion || !controller.snapshot().active) {
      render(controller.snapshot());
      return;
    }
  }
  controller.move(from + to + promotion);
}
if (isBot) {
  el('opponent-avatar-placeholder').hidden = true;
  el('bot-avatar').hidden = false;
  el('bot-setup').hidden = false;
  el('offer-draw').hidden = true;
  el('game-format').textContent = 'Computer · 10 min';
  el('game-status').textContent = 'Choose settings to start.';
  el('opponent-name').textContent = 'Computer';
  controller = createBotGame({
    onChange: render,
    onTick: ({ clock, humanColor }) => {
      el('opponent-status').textContent = time(
        clock.remaining(humanColor === 'white' ? 'black' : 'white'),
      );
      el('player-status').textContent = time(clock.remaining(humanColor));
    },
    onError: (message) => {
      el('game-status').textContent = message;
    },
  });
  el('start-game').addEventListener('click', () => {
    gameVersion += 1;
    dialog.close();
    const color = el('bot-color').value;
    ground.set({ orientation: color });
    el('bot-setup').hidden = true;
    el('new-game').hidden = false;
    controller.start(color, el('bot-level').value);
  });
  el('resign').addEventListener('click', () => {
    gameVersion += 1;
    dialog.close();
    controller.resign();
  });
  el('new-game').addEventListener('click', () => {
    if (controller.snapshot().active && !window.confirm('End this game and start a new one?')) {
      return;
    }
    gameVersion += 1;
    dialog.close();
    if (controller.snapshot().active) {
      controller.resign();
    }
    el('bot-setup').hidden = false;
    el('new-game').hidden = true;
    el('game-status').textContent = 'Choose settings to start.';
  });
  setInterval(() => controller.tick(), 100);
} else {
  onlinePage = mountOnlinePage({ ground, dialog });
}
