// @ts-check
/// <reference types="vite/client" />
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';
import { createStockfishBot } from '../../bot/stockfish.js';
import { materialSummary, renderMaterial } from '../board/material.js';
import { COLORS, createClock } from './clock.js';
import { createGame } from './game.js';

const INITIAL_SECONDS = 600;
const TICK_MS = 100;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/** @typedef {import('./clock.js').ColorName} ColorName */

/** @typedef {import('@lichess-org/chessground/types').Key} Key */

/** @typedef {'q' | 'r' | 'b' | 'n'} PromotionPiece */

/** @type {Record<ColorName, string>} */
const COLOR_LABELS = { white: 'White', black: 'Black' };
/** @type {Record<ColorName, ColorName>} */
const OPPONENTS = { white: 'black', black: 'white' };
/** @type {Record<string, string>} */
const DRAW_TEXTS = {
  stalemate: 'Draw by stalemate.',
  'threefold-repetition': 'Draw by threefold repetition.',
  'fifty-move-rule': 'Draw by the fifty-move rule.',
  'insufficient-material': 'Draw by insufficient material.',
};

/**
 * @param {string} id
 * @returns {HTMLElement} The element, which index.html always provides.
 */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const promotionDialog = /** @type {HTMLDialogElement} */ (byId('promotion-dialog'));
const statusElement = byId('status');
const boardElement = byId('board');
const newGameButton = byId('new-game');
const resignGameButton = byId('resign');
const undoButton = /** @type {HTMLButtonElement} */ (byId('undo'));
/** @type {Record<ColorName, HTMLElement>} */
const materialElements = {
  white: byId('white-material'),
  black: byId('black-material'),
};
/** @type {Record<ColorName, HTMLElement>} */
const clockElements = {
  white: byId('white-clock'),
  black: byId('black-clock'),
};

const clock = createClock({
  initialSeconds: INITIAL_SECONDS,
  now: () => Date.now(),
});
/** @type {ReturnType<typeof createGame>} */
let game;
let gameOver = false;
/** @type {ColorName | null} */
let timeLoser = null;
/** @type {ColorName | null} */
let resignedColor = null;
/** @type {"bot" | "pvp"} */
let mode = 'pvp';
/** @type {ReturnType<typeof createStockfishBot> | null} */
let bot = null;
/** @type {"easy" | "medium" | "hard" | "max"} */
let botLvl = 'easy';
/** @type {ColorName | "white" | "black"} */
let humanColor = 'white';
/** @type {number} */
let gameId = 0;
/** Bumped by undo, so a bot reply that was still being worked out is dropped. */
let botRequest = 0;

const ground = Chessground(boardElement, {
  orientation: 'white',
  movable: { free: false, events: { after: onMove } },
  premovable: { enabled: false },
});

/** Makes the board match the game. */
function syncBoard() {
  const turn = game.turn();
  const dests = /** @type {Map<Key, Key[]>} */ (game.legalMoves());
  const last = game.lastMove();
  const lastMove = last ? /** @type {Key[]} */ ([last.slice(0, 2), last.slice(2, 4)]) : undefined;
  ground.set({
    fen: game.fen(),
    turnColor: turn,
    check: game.status().inCheck,
    lastMove,
    movable: { color: whoCanMove(), dests },
  });
  renderMaterialDifference();
  renderUndo();
}

/** Shows the material difference beside each player (#137). */
function renderMaterialDifference() {
  const summary = materialSummary(game.state());
  for (const color of COLORS) {
    renderMaterial(materialElements[color], summary[color]);
  }
}

/**
 * @param {number} ms
 * @returns {string} The time as m:ss, rounded up to the next second.
 */
function formatTime(ms) {
  const totalSeconds = Math.ceil(ms / MS_PER_SECOND);
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = String(totalSeconds % SECONDS_PER_MINUTE).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function renderClocks() {
  for (const color of COLORS) {
    clockElements[color].textContent = formatTime(clock.remaining(color));
  }
}

/** @returns {string} The status line text for the current situation. */
function statusText() {
  if (timeLoser) {
    return `${COLOR_LABELS[OPPONENTS[timeLoser]]} wins on time.`;
  }
  if (resignedColor) {
    return `${COLOR_LABELS[OPPONENTS[resignedColor]]} wins by resignation.`;
  }
  const { status, winner, drawReason, inCheck } = game.status();
  // `&& winner` only narrows the type for @ts-check: checkmate always has a winner.
  if (status === 'checkmate' && winner) {
    return `Checkmate. ${COLOR_LABELS[winner]} wins.`;
  }
  if (drawReason) {
    return DRAW_TEXTS[drawReason];
  }
  const text = `${COLOR_LABELS[game.turn()]} to move`;
  return inCheck ? `${text}, in check` : text;
}

function renderStatus() {
  statusElement.textContent = statusText();
}

function endGame() {
  clock.stop();
  ground.cancelPremove();
  ground.stop();
  gameOver = true;
  renderStatus();
  renderUndo();
  promotionDialog.close(); // no-op when closed; a pending choice resolves to null
}

function endOnTime() {
  timeLoser = clock.flagged();
  endGame();
}

/**
 * Asks the player which piece to promote to.
 * @returns {Promise<PromotionPiece | null>} The choice, or null if the dialog was dismissed.
 */
function askPromotion() {
  return new Promise((resolve) => {
    // Reset first so a choice from an earlier promotion cannot leak in.
    promotionDialog.returnValue = '';
    promotionDialog.addEventListener(
      'close',
      () => resolve(/** @type {PromotionPiece | null} */ (promotionDialog.returnValue || null)),
      { once: true },
    );
    promotionDialog.showModal();
  });
}

/**
 * @param {Key} from
 * @param {Key} to
 */
async function onMove(from, to) {
  if (!game.isPromotion(from, to)) {
    play(from, to);
    return;
  }
  const thisGame = gameId;
  const choice = await askPromotion();
  if (choice === null || gameOver || gameId !== thisGame) {
    // Chessground already moved the pawn, so put the real position back.
    syncBoard();
    if (gameOver) {
      ground.stop(); // syncBoard re-enables moves
    }
    return;
  }
  play(from, to, choice);
}

async function playBotMove() {
  const thisGame = gameId;
  const thisRequest = botRequest;
  bot ??= createStockfishBot();
  try {
    const uci = await bot.getBotMove(game.fen(), botLvl);
    if (thisGame !== gameId || thisRequest !== botRequest || gameOver) {
      return;
    } // new game, undo, or game ended while thinking
    play(
      /** @type {Key} */ (uci.slice(0, 2)),
      /** @type {Key} */ (uci.slice(2, 4)),
      /** @type {PromotionPiece | ''} */ (uci.slice(4)),
    );
    // My premove, if any (#139). Chessground only plays it if it's legal now; otherwise it's
    // dropped quietly.
    if (!gameOver) {
      ground.playPremove();
    }
  } catch (error) {
    console.error(error);
    statusElement.textContent = 'The bot failed to move. Start a new game.';
  }
}

/**
 * @param {Key} from
 * @param {Key} to
 * @param {PromotionPiece | ''} [promotion] - Piece letter for a promotion, such as `n`.
 */
function play(from, to, promotion = '') {
  if (clock.flagged()) {
    syncBoard();
    endOnTime();
    return;
  }
  const result = game.move(from + to + promotion);
  if (result.ok === false) {
    console.error(result.error);
    syncBoard();
    return;
  }
  syncBoard();
  if (game.status().status === 'active') {
    clock.start(game.turn());
    renderStatus();
    if (mode === 'bot' && game.turn() !== humanColor) {
      playBotMove();
    }
  } else {
    endGame();
  }
}

function whoCanMove() {
  // Against the bot I can always move my pieces: on the bot's turn Chessground takes it as a
  // premove (#139) and plays it once the bot has replied.
  return mode === 'pvp' ? game.turn() : humanColor;
}

function startNewGame() {
  game = createGame();
  gameId = gameId + 1;
  promotionDialog.close(); // a pending choice resolves to null and is discarded
  clock.reset();
  gameOver = false;
  timeLoser = null;
  resignedColor = null;
  ground.cancelMove();
  ground.cancelPremove();
  ground.set({
    orientation: mode === 'bot' ? humanColor : 'white',
    premovable: { enabled: mode === 'bot' },
  });
  syncBoard();
  renderStatus();
  renderClocks();
  if (mode === 'bot' && game.turn() !== humanColor) {
    playBotMove();
  }
}

/**
 * How many moves Undo takes back against the bot (#138): my move and the bot's reply, so it's
 * my turn again; only my move while the bot is still thinking. 0 when there's nothing to undo.
 * @returns {number}
 */
function undoPlies() {
  if (mode !== 'bot' || timeLoser || resignedColor) {
    return 0;
  }
  const plies = game.turn() === humanColor ? 2 : 1;
  // Never undo past my first move: the bot would have to move first again.
  const firstHumanPly = humanColor === 'white' ? 1 : 2;
  return game.plyCount() - plies >= firstHumanPly - 1 ? plies : 0;
}

function renderUndo() {
  undoButton.hidden = mode !== 'bot';
  undoButton.disabled = undoPlies() === 0;
}

function undoMove() {
  const plies = undoPlies();
  if (plies === 0) {
    return;
  }
  botRequest += 1; // drop a bot reply still being worked out
  promotionDialog.close();
  ground.cancelMove();
  ground.cancelPremove();
  game.undo(plies);
  gameOver = false;
  // Time already used stays used, like a takeback on lichess; my clock runs again.
  clock.start(humanColor);
  syncBoard();
  renderStatus();
}

function resignGame() {
  if (!gameOver) {
    // In bot mode only the human can press Resign, even on the bot's turn.
    resignedColor = mode === 'bot' ? humanColor : game.turn();
    endGame();
  }
}

const modeOptions = byId('mode-options');

modeOptions?.addEventListener('click', (event) => {
  const button = /** @type {HTMLElement} */ (event.target).closest('button');
  if (!button) {
    return;
  }

  mode = /** @type {typeof mode} */ (button.dataset.mode);

  if (button.dataset.level) {
    botLvl = /** @type {typeof botLvl} */ (button.dataset.level);
  }

  for (const other of modeOptions.querySelectorAll('button')) {
    other.setAttribute('aria-pressed', String(other === button));
  }
  startNewGame();
});

const HumanOptions = byId('color-options');

HumanOptions?.addEventListener('click', (event) => {
  const button = /** @type {HTMLElement} */ (event.target).closest('button');
  if (!button) {
    return;
  }

  humanColor = /** @type {typeof humanColor} */ (button.dataset.color);

  for (const other of HumanOptions.querySelectorAll('button')) {
    other.setAttribute('aria-pressed', String(other === button));
  }
  startNewGame();
});

resignGameButton.addEventListener('click', resignGame);
undoButton.addEventListener('click', undoMove);

setInterval(() => {
  renderClocks();
  if (!gameOver && clock.flagged()) {
    endOnTime();
  }
}, TICK_MS);

newGameButton.addEventListener('click', startNewGame);
startNewGame();

// The guest entry starts a game against the computer.
if (new URLSearchParams(location.search).get('mode') === 'bot') {
  /** @type {HTMLButtonElement | null} */
  const easyBotButton = document.querySelector('[data-mode="bot"][data-level="easy"]');
  easyBotButton?.click();
}
