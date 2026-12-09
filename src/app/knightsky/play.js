import { initAuth, onSessionDeleted } from '../../atproto/auth.js';
import { ELO_RANGE } from '../../bot/stockfish.js';
import { loadOpeningBook, openingAfterMoves } from '../../engine/index.js';
import { opposite } from '../../shared/colors.js';
import { RESIGN_ARMED, createAnnouncer, flipMessage, refusedMessage } from '../board/announcer.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { createGameOverPanel, resultToken } from '../board/gameOver.js';
import { alertKing } from '../board/kingAlert.js';
import { capturedSummary, renderMaterial } from '../board/material.js';
import { createPremoveQueue } from '../board/premoves.js';
import { createPromotionPicker } from '../board/promotion.js';
import { browserSessionStorage } from '../board/sessionSetting.js';
import { isShortcut } from '../board/shortcut.js';
import { createSoundPlayer, soundForMove, unlockOnGesture } from '../board/sounds.js';
import { parseTypedMove, typedMoveBlocked } from '../board/typedMove.js';
import { ELO_STEP, clampElo, loadElo, opponentLabel, saveElo } from '../game/botStrength.js';
import { clockText } from '../game/clock.js';
import { hintLabel, showHintMove } from '../game/hint.js';
import { createLowTimeWarner } from '../game/lowTime.js';
import {
  TIME_CONTROLS,
  loadTimeControl,
  saveTimeControl,
  timeControl,
} from '../game/timeControl.js';
import { loadAvatar } from './avatar.js';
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
const boardElement = el('board');
const ground = createBoard(boardElement, {
  viewOnly: false,
  // Only the squares: Chessground also passes its move metadata, which is not a promotion.
  onMove: (from, to) => onMove(from, to),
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
const storage = browserSessionStorage();
const sounds = createSoundPlayer({ storage });
unlockOnGesture(sounds, document);
const announcer = createAnnouncer(document.body);
const gameOverPanel = createGameOverPanel();
const promotionPicker = createPromotionPicker(boardElement);
// Resigning takes two clicks (#154), against the computer and in online games (#117).
const resignConfirm = createConfirmButton(document.getElementById('resign'), {
  label: 'Resign',
  confirmLabel: 'Confirm resign?',
  onConfirm: () => {
    if (!isBot) {
      void onlinePage?.resign();
      return;
    }
    gameVersion += 1;
    promotionPicker.close();
    controller.resign();
  },
  onArm: () => announcer.say(RESIGN_ARMED),
});
/** Moves already played a sound for, and whether the game-over panel was shown, this game. */
let heard = 0;
let shownEnd = false;
// Against the computer (#210): hints (#152), the low-time beep (#149) and the opening name (#147).
let hintsUsed = 0;
let hintThinking = false;
let shownPgn = '';
const lowTimeWarner = createLowTimeWarner();
/** @type {import('../../engine/openings.js').OpeningBook | null} */
let openingBook = null;

function flipBoard() {
  ground.toggleOrientation();
  announcer.say(flipMessage(ground.state.orientation));
}
el('flip-board').setAttribute('aria-keyshortcuts', 'F');
el('flip-board').addEventListener('click', flipBoard);
// Sound on or off, remembered for the session, as on the demo page (#260).
function renderSoundButton() {
  el('sound').setAttribute('aria-pressed', String(!sounds.isMuted()));
}
el('sound').addEventListener('click', () => {
  sounds.setMuted(!sounds.isMuted());
  renderSoundButton();
});
renderSoundButton();
document.addEventListener('keydown', (event) => {
  if (isShortcut(event, 'f') && !el('flip-board').disabled) {
    flipBoard();
  } else if (isShortcut(event, 'Escape')) {
    clearPremoves();
  }
});

function time(ms) {
  if (ms === Infinity) {
    return ''; // No clock
  }
  return clockText(ms);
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
  if (pgn !== shownPgn) {
    shownPgn = pgn;
    ground.setAutoShapes([]); // a hint arrow is only for the position it was given in
  }
  premoves.drawArrows(); // after the clearing above, so the queued arrows stay
  playSounds(state);
  if (taken) {
    playPremove(taken);
  }
  renderExtras(state);
  const turnName = game.turn() === 'white' ? 'White' : 'Black';
  const moveText = state.pvp ? `${turnName} to move` : 'Your move';
  el('game-status').textContent =
    result ||
    (thinking ? 'Computer is thinking…' : active ? moveText : 'Choose settings to start.');
  const bottom = bottomColor(state);
  if (state.pvp) {
    el('opponent-name').textContent = 'Player 2';
    el('opponent-detail').textContent = 'Black';
    el('player-name').textContent = 'Player 1';
    el('player-detail').textContent = 'White';
  } else {
    el('player-name').textContent = 'You';
    el('opponent-name').textContent = 'Computer';
    const strength = opponentLabel(level, state.elo).replace(/^vs (Bot )?/, '');
    el('opponent-detail').textContent =
      `${strength} · ${humanColor === 'white' ? 'Black' : 'White'}`;
    el('player-detail').textContent = humanColor === 'white' ? 'White' : 'Black';
  }
  el('opponent-status').textContent = time(clock.remaining(opposite(bottom)));
  el('player-status').textContent = time(clock.remaining(bottom));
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

/** The colour at the bottom: mine against the computer, White for two players (#260). */
function bottomColor({ pvp, humanColor }) {
  return pvp ? 'white' : humanColor;
}

/** Undo, Hint, captured pieces and the opening name against the computer (#210). */
function renderExtras({ game, active, thinking, humanColor, pvp }) {
  el('undo').hidden = false;
  el('undo').disabled = !controller.canUndo();
  const myTurn = active && !thinking && game.turn() === humanColor;
  el('hint').hidden = pvp; // no computer to ask with two players (#260)
  el('hint').disabled = !myTurn || hintThinking;
  el('hint').textContent = hintLabel(hintsUsed, hintThinking);
  const summary = capturedSummary(game.states());
  const bottom = bottomColor({ pvp, humanColor });
  renderMaterial(el('player-material'), summary[bottom]);
  renderMaterial(el('opponent-material'), summary[opposite(bottom)]);
  const opening = openingBook && openingAfterMoves(game.moves(), openingBook);
  // A label instead of the ECO code (#254): most players don't know codes like "B00", so it read
  // like an error. The code stays in the tooltip for those who do.
  el('game-opening').textContent = opening ? `Opening · ${opening.name}` : '';
  el('game-opening').title = opening ? `ECO code ${opening.eco}` : '';
  el('game-opening').hidden = !opening; // no empty strip once out of the book
}

/** Shows the computer's best move as a blue arrow (#152), and says it for screen readers. */
async function showHint() {
  const version = gameVersion;
  hintThinking = true;
  render(controller.snapshot());
  try {
    const uci = await controller.hint();
    if (uci && version === gameVersion) {
      hintsUsed += 1;
      showHintMove(ground, announcer, uci);
    }
  } catch (error) {
    console.error(error);
  } finally {
    hintThinking = false;
    render(controller.snapshot());
  }
}

/** Takes back my last move and the computer's reply (#138); both clocks go back too. */
function undoMove() {
  gameVersion += 1;
  promotionPicker.close();
  resignConfirm.reset();
  premoves.clear();
  controller.undo();
}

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
function showGameOver(state) {
  const { game, active, end, humanColor, level } = state;
  if (active || !end || shownEnd) {
    return;
  }
  shownEnd = true;
  const bot = `Computer (${el('bot-level').selectedOptions[0]?.textContent ?? level})`;
  const players = state.pvp
    ? { white: 'Player 1', black: 'Player 2' }
    : humanColor === 'white'
      ? { white: 'You', black: bot }
      : { white: bot, black: 'You' };
  gameOverPanel.show({
    result: end.result,
    reason: end.reason,
    pgn: game.pgn(resultToken(end.winner), players),
    onRematch: () => startGame(opposite(humanColor), level),
    returnFocus: el('new-game'), // not the Resign just pressed (#260)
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
/** Plays a move typed in the box under the board (#80), as if it was made on the board. */
el('typed-move').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = el('typed-move-input');
  const botState = isBot ? controller?.snapshot() : null;
  const view = isBot ? null : onlinePage?.store?.get(onlinePage.selectedId);
  const fen = isBot ? botState?.active && botState.game.fen() : onlinePage?.currentGame?.fen();
  // Checked before the input is cleared, so a move that can't be played yet stays typed.
  const blocked = typedMoveBlocked({
    started: Boolean(fen),
    thinking: botState?.thinking,
    myTurn: isBot ? botState?.game.turn() === botState?.humanColor : view?.phase === 'myTurn',
  });
  if (blocked) {
    el('typed-move-error').textContent = blocked;
    return;
  }
  const typed = parseTypedMove(/** @type {string} */ (fen), input.value);
  if (!typed.ok) {
    el('typed-move-error').textContent = typed.message;
    return;
  }
  el('typed-move-error').textContent = '';
  input.value = '';
  void onMove(typed.from, typed.to, typed.promotion);
});

/**
 * @param {string} from
 * @param {string} to
 * @param {string} [typedPromotion] - A piece typed with the move (#80), so the picker doesn't ask.
 */
async function onMove(from, to, typedPromotion = '') {
  if (!isBot) {
    await onlinePage?.move(from, to, typedPromotion);
    return;
  }
  const state = controller.snapshot();
  if (!state.active || state.thinking) {
    render(state);
    return;
  }
  let promotion = state.game.isPromotion(from, to) ? typedPromotion : '';
  if (state.game.isPromotion(from, to) && !promotion) {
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
  const elo = clampElo(Number(el('bot-elo').value));
  const chosenTime = timeControl(el('bot-time').value);
  saveElo(storage, elo);
  saveTimeControl(storage, chosenTime.id);
  const pvp = el('bot-opponent').value === 'pvp';
  el('game-format').textContent = `${pvp ? 'Two players' : 'Computer'} · ${chosenTime.label}`;
  hintsUsed = 0;
  lowTimeWarner.reset();
  ground.setAutoShapes([]);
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
  ground.set({ orientation: pvp ? 'white' : color });
  el('bot-setup').hidden = true;
  el('new-game').hidden = false;
  el('opponent-avatar-placeholder').hidden = !pvp;
  el('bot-avatar').hidden = pvp;
  controller.start(color, level, { elo, timeControl: chosenTime, pvp });
}

/** The time-control and Elo choices (#153, #141), remembered for the session. */
function setUpChoices() {
  const time = el('bot-time');
  for (const choice of TIME_CONTROLS) {
    time.append(new Option(choice.label, choice.id));
  }
  time.value = loadTimeControl(storage).id;
  el('game-format').textContent = `Computer · ${timeControl(time.value).label}`;
  const elo = el('bot-elo');
  Object.assign(elo, { min: ELO_RANGE.min, max: ELO_RANGE.max, step: ELO_STEP });
  elo.value = String(loadElo(storage));
  const showElo = () => {
    el('bot-elo-value').textContent = elo.value;
    el('bot-elo').hidden = el('bot-elo-label').hidden = el('bot-level').value !== 'elo';
  };
  elo.addEventListener('input', showElo);
  // Two players on one device (#260) need no difficulty or colour.
  const showOpponent = () => {
    const pvp = el('bot-opponent').value === 'pvp';
    el('computer-choices').hidden = el('color-choice').hidden = pvp;
    el('setup-heading').textContent = pvp ? 'Two players' : 'Play the computer';
  };
  el('bot-opponent').addEventListener('change', showOpponent);
  // My games' "Two players on this device" opens the setup with it chosen (#260).
  if (new URLSearchParams(location.search).get('opponent') === 'pvp') {
    el('bot-opponent').value = 'pvp';
  }
  showOpponent();
  el('bot-level').addEventListener('change', showElo);
  showElo();
}
/** Restore the header avatar without requiring authentication for computer games. */
async function loadBotHeaderAvatar() {
  const avatar = el('nav-avatar');
  try {
    const session = await initAuth();
    if (session && avatar) {
      onSessionDeleted((sub) => {
        if (sub === session.sub) {
          avatar.textContent = '?';
        }
      });
      await loadAvatar(avatar, session.sub);
    }
  } catch (error) {
    console.warn('Could not restore the header avatar', error);
  }
}

if (isBot) {
  void loadBotHeaderAvatar();
  el('opponent-avatar-placeholder').hidden = true;
  el('bot-avatar').hidden = false;
  el('bot-setup').hidden = false;
  el('offer-draw').hidden = true;
  el('game-status').textContent = 'Choose settings to start.';
  el('opponent-name').textContent = 'Computer';
  controller = createBotGame({
    onChange: render,
    onTick: ({ clock, humanColor, pvp }) => {
      const bottom = bottomColor({ pvp, humanColor });
      el('opponent-status').textContent = time(clock.remaining(opposite(bottom)));
      el('player-status').textContent = time(clock.remaining(bottom));
      if (lowTimeWarner.check(clock.remaining, [humanColor]).length > 0) {
        sounds.play('lowTime'); // only my clock, once under 10 s (#149)
      }
    },
    onError: (message) => {
      el('game-status').textContent = message;
    },
  });
  ground.set({ premovable: { enabled: true } });
  setUpChoices();
  el('undo').addEventListener('click', undoMove);
  el('hint').addEventListener('click', () => void showHint());
  // Loaded after the board, so the opening book isn't part of the first page load.
  void loadOpeningBook().then((book) => {
    openingBook = book;
    render(controller.snapshot());
  });
  el('start-game').addEventListener('click', () =>
    startGame(el('bot-color').value, el('bot-level').value),
  );
  // New game takes two clicks while a game is on, like Resign (#154), instead of the browser's
  // own confirm box; with no game on, one click.
  createConfirmButton(el('new-game'), {
    label: 'New game',
    confirmLabel: 'End game?',
    needsConfirm: () => controller.snapshot().active,
    onArm: () => announcer.say('Click New game again to end this game.'),
    onConfirm: () => {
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
    },
  });
  setInterval(() => controller.tick(), 100);
} else {
  ground.set({ premovable: { enabled: true } });
  onlinePage = mountOnlinePage({
    ground,
    promotionPicker,
    premoves,
    resignConfirm,
    announcer,
    sounds,
    gameOver: gameOverPanel,
    headerAvatar: el('nav-avatar'),
  });
}
