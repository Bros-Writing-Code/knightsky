import { opposite } from '../../shared/colors.js';
import { RESIGN_ARMED, createAnnouncer, flipMessage, refusedMessage } from '../board/announcer.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { createGameOverPanel, resultToken } from '../board/gameOver.js';
import { alertKing } from '../board/kingAlert.js';
import { createPremoveQueue } from '../board/premoves.js';
import { createPromotionPicker } from '../board/promotion.js';
import { browserSessionStorage } from '../board/sessionSetting.js';
import { isShortcut } from '../board/shortcut.js';
import { createSoundPlayer, soundForMove, unlockOnGesture } from '../board/sounds.js';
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
const boardElement = el('board');
const ground = createBoard(boardElement, {
  viewOnly: false,
  onMove,
  onSelect,
  onPremove: (from, to) => premoves.add(from, to),
});
/** Several premoves in a row (#139), against the computer and online. */
const premoves = createPremoveQueue(ground);
/** The queued premove taken to play after this render (#139), until it is played. */
let scheduledPremove = null;
// The demo page's shared pieces (#210): sounds, announcements, the game-over panel, the promotion
// picker over the board and the two-click Resign. Bot games use all of them; online games get
// them in the next step.
const sounds = createSoundPlayer({ storage: browserSessionStorage() });
unlockOnGesture(sounds, document);
const announcer = createAnnouncer(document.body);
const gameOverPanel = createGameOverPanel();
const promotionPicker = createPromotionPicker(boardElement);
// Resigning takes two clicks (#154). Against the computer only; online Resign is #117/#175.
const resignConfirm = isBot
  ? createConfirmButton(document.getElementById('resign'), {
      label: 'Resign',
      confirmLabel: 'Confirm resign?',
      onConfirm: () => {
        gameVersion += 1;
        promotionPicker.close();
        controller.resign();
      },
      onArm: () => announcer.say(RESIGN_ARMED),
    })
  : { reset() {} };
/** Moves already played a sound for, and whether the game-over panel was shown, this game. */
let heard = 0;
let shownEnd = false;

function flipBoard() {
  ground.toggleOrientation();
  announcer.say(flipMessage(ground.state.orientation));
}
el('flip-board').setAttribute('aria-keyshortcuts', 'F');
el('flip-board').addEventListener('click', flipBoard);
document.addEventListener('keydown', (event) => {
  if (isShortcut(event, 'f') && !el('flip-board').disabled) {
    flipBoard();
  } else if (isShortcut(event, 'Escape')) {
    clearPremoves();
  }
});

function time(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function render(state) {
  const { game, clock, active, thinking, humanColor, level, lastMove, pgn, result } = state;
  if (!active) {
    promotionPicker.close();
    premoves.clear();
    scheduledPremove = null;
  }
  // On my turn the first queued premove (#139) is taken now, so the board can show it as played.
  // One already taken and waiting to be played stays the one shown, so a second render before
  // it is played doesn't take the next one too.
  const mine = active && !thinking && game.turn() === humanColor;
  const taken = mine && !scheduledPremove ? premoves.next(game) : null;
  const next = mine ? (scheduledPremove ?? taken) : null;
  ground.set({
    // The real position with the queued premoves made on it, so they don't slide back and forth.
    fen: premoves.fen(game.fen(), next ? [next] : []),
    turnColor: game.turn(),
    check: game.status().inCheck,
    lastMove,
    // My pieces stay movable on the computer's turn too, which queues a premove (#139).
    movable: { color: active ? humanColor : undefined, dests: game.legalMoves() },
  });
  premoves.drawArrows();
  playSounds(state);
  if (taken) {
    playPremove(taken);
  }
  el('game-status').textContent =
    result ||
    (thinking ? 'Computer is thinking…' : active ? 'Your move' : 'Choose settings to start.');
  el('opponent-name').textContent = 'Computer';
  el('opponent-detail').textContent = `${level} · ${humanColor === 'white' ? 'Black' : 'White'}`;
  el('player-detail').textContent = humanColor === 'white' ? 'White' : 'Black';
  el('opponent-status').textContent = time(clock.remaining(opposite(humanColor)));
  el('player-status').textContent = time(clock.remaining(humanColor));
  el('resign').disabled = !active;
  renderMoveList(el('move-list'), el('moves-empty'), pgn);
  showGameOver(state);
}

/** Plays a queued premove (#139) taken by premoves.next() once it was my turn. */
function playPremove(next) {
  const version = gameVersion;
  scheduledPremove = next;
  // After this render finishes, so the move isn't played in the middle of it.
  setTimeout(() => {
    if (scheduledPremove !== next) {
      return; // dropped meanwhile (undo, new game, or the queue was cleared)
    }
    scheduledPremove = null;
    if (version === gameVersion) {
      resignConfirm.reset();
      controller.move(next.from + next.to + next.promotion);
    }
  }, 0);
}

/** Right-click on the board or Escape drops every queued premove, like chess.com. */
function clearPremoves() {
  if (premoves.size === 0) {
    return false;
  }
  premoves.clear();
  scheduledPremove = null;
  if (isBot) {
    render(controller.snapshot());
  } else {
    onlinePage?.redraw();
  }
  return true;
}
boardElement.addEventListener('contextmenu', (event) => {
  if (clearPremoves()) {
    event.preventDefault();
  }
});

/** One sound per new move, from its SAN, and the end sound when the game ends without one. */
function playSounds({ game, active, result }) {
  const played = game.moves().length;
  if (played > heard) {
    sounds.play(soundForMove({ san: game.lastSan() ?? '', gameOver: !active && Boolean(result) }));
  } else if (!active && result && !shownEnd) {
    sounds.play('end');
  }
  heard = played;
}

/** The game-over panel (#150) once per game: result, reason, Rematch and Copy PGN. */
function showGameOver({ game, active, end, humanColor, level }) {
  if (active || !end || shownEnd) {
    return;
  }
  shownEnd = true;
  const bot = `Computer (${el('bot-level').selectedOptions[0]?.textContent ?? level})`;
  const players =
    humanColor === 'white' ? { white: 'You', black: bot } : { white: bot, black: 'You' };
  gameOverPanel.show({
    result: end.result,
    reason: end.reason,
    pgn: game.pgn(resultToken(end.winner), players),
    onRematch: () => startGame(opposite(humanColor), level),
  });
}

/** Picking up a piece that can't move blinks my king and says why (#148). */
function onSelect(square) {
  const state = controller?.snapshot();
  if (!state?.active || state.thinking || state.game.turn() !== state.humanColor) {
    return;
  }
  if (ground.state.pieces.get(square)?.color !== state.humanColor) {
    return;
  }
  const reason = state.game.whyNoMoves(square);
  if (!reason) {
    return;
  }
  const king = [...ground.state.pieces].find(
    ([, piece]) => piece.role === 'king' && piece.color === state.humanColor,
  );
  if (king) {
    alertKing(boardElement, king[0], ground.state.orientation);
  }
  sounds.play('refused');
  announcer.say(refusedMessage(reason));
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
    el('flip-board').disabled = true; // the picker is drawn for this orientation
    const choice = await promotionPicker.ask({
      square: to,
      color: state.humanColor,
      orientation: ground.state.orientation,
    });
    el('flip-board').disabled = false;
    if (!choice || version !== gameVersion || !controller.snapshot().active) {
      render(controller.snapshot());
      return;
    }
    promotion = choice;
  }
  resignConfirm.reset(); // my own move cancels a half-armed Resign
  controller.move(from + to + promotion);
}

/** Starts a game against the computer (also Rematch: same level, colors swapped). */
function startGame(color, level) {
  gameVersion += 1;
  promotionPicker.close();
  gameOverPanel.close();
  resignConfirm.reset();
  premoves.clear();
  scheduledPremove = null;
  heard = 0;
  shownEnd = false;
  el('bot-color').value = color;
  el('bot-level').value = level;
  ground.set({ orientation: color });
  el('bot-setup').hidden = true;
  el('new-game').hidden = false;
  controller.start(color, level);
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
      el('opponent-status').textContent = time(clock.remaining(opposite(humanColor)));
      el('player-status').textContent = time(clock.remaining(humanColor));
    },
    onError: (message) => {
      el('game-status').textContent = message;
    },
  });
  ground.set({ premovable: { enabled: true } });
  el('start-game').addEventListener('click', () =>
    startGame(el('bot-color').value, el('bot-level').value),
  );
  el('new-game').addEventListener('click', () => {
    if (controller.snapshot().active && !window.confirm('End this game and start a new one?')) {
      return;
    }
    gameVersion += 1;
    promotionPicker.close();
    resignConfirm.reset();
    premoves.clear();
    scheduledPremove = null;
    if (controller.snapshot().active) {
      shownEnd = true; // straight to the settings: no game-over panel for a game I chose to leave
      controller.resign();
    }
    el('bot-setup').hidden = false;
    el('new-game').hidden = true;
    el('game-status').textContent = 'Choose settings to start.';
  });
  setInterval(() => controller.tick(), 100);
} else {
  ground.set({ premovable: { enabled: true } });
  onlinePage = mountOnlinePage({ ground, dialog, premoves });
}
