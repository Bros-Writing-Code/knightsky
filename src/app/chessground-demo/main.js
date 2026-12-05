// @ts-check
/// <reference types="vite/client" />
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';
import { ELO_RANGE, createStockfishBot } from '../../bot/stockfish.js';
import { loadOpeningBook, openingAfterMoves } from '../../engine/index.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { renderCoordinates } from '../board/coordinates.js';
import { createGameOverPanel, resultToken } from '../board/gameOver.js';
import { alertKing } from '../board/kingAlert.js';
import { capturedSummary, renderMaterial } from '../board/material.js';
import { createPromotionPicker } from '../board/promotion.js';
import { createSoundPlayer, soundForMove } from '../board/sounds.js';
import { botLevel, clampElo, loadElo, opponentLabel, saveElo } from './botStrength.js';
import { COLORS, createClock } from './clock.js';
import { createGame } from './game.js';
import { HINT_LEVEL, hintArrow, hintLabel } from './hint.js';
import { TIME_CONTROLS, loadTimeControl, saveTimeControl, timeControl } from './timeControl.js';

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

const statusElement = byId('status');
const opponentElement = byId('opponent');
const openingElement = byId('opening');
const eloSlider = /** @type {HTMLInputElement} */ (byId('bot-elo'));
const eloValue = byId('bot-elo-value');
const boardElement = byId('board');
const newGameButton = byId('new-game');
const resignGameButton = byId('resign');
const undoButton = /** @type {HTMLButtonElement} */ (byId('undo'));
const hintButton = /** @type {HTMLButtonElement} */ (byId('hint'));
/** Both clocks before each move of this game, so Undo can put the times back (#138). */
/** @type {Record<ColorName, number>[]} */
const clockHistory = [];
let hintsUsed = 0;
let hintThinking = false;
/** Bumped every time the board is redrawn, so a hint can tell it is still for this position. */
let boardVersion = 0;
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

/** The time control (QoL 13 of #95), remembered for the session. */
let chosenTime = loadTimeControl(sessionStorageOrUndefined());
const clock = createClock({ ...chosenTime, now: () => Date.now() });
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
/** @type {import('./botStrength.js').StrengthChoice} */
let botLvl = 'easy';
/** The slider's Elo (#141), remembered for the session; `gameElo` is what this game uses. */
let botElo = loadElo(sessionStorageOrUndefined());
let gameElo = botElo;
/** @type {ColorName | "white" | "black"} */
let humanColor = 'white';
/** @type {number} */
let gameId = 0;
/** Bumped by undo, so a bot reply that was still being worked out is dropped. */
let botRequest = 0;

const ground = Chessground(boardElement, {
  orientation: 'white',
  coordinates: false, // drawn bigger by renderCoordinates()
  events: { select: onSelect },
  movable: { free: false, events: { after: onMove } },
  premovable: { enabled: false },
});
const promotionPicker = createPromotionPicker(boardElement);
const gameOverPanel = createGameOverPanel(boardElement);
const sounds = createSoundPlayer({ storage: sessionStorageOrUndefined() });
const soundButton = byId('sound');
const LOW_TIME_MS = 10000;
/** Sides already warned about low time this game. */
const lowTimeWarned = new Set();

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
  renderOpening();
  boardVersion += 1;
  ground.setAutoShapes([]); // a hint arrow is only for the position it was given in
  resignConfirm.reset(); // a move cancels a half-finished resign
  renderHint();
}

function renderHint() {
  hintButton.hidden = mode !== 'bot';
  hintButton.disabled = gameOver || hintThinking || game.turn() !== humanColor;
  hintButton.textContent = hintLabel(hintsUsed, hintThinking);
}

/** Shows Stockfish's best move for my side as an arrow (QoL 12 of #95). */
async function showHint() {
  if (hintButton.disabled) {
    return;
  }
  // Not the FEN: a new game starts from the same FEN, so a hint from the old game would match.
  const version = boardVersion;
  hintThinking = true;
  renderHint();
  bot ??= createStockfishBot();
  try {
    const uci = await bot.getBotMove(game.fen(), HINT_LEVEL);
    if (version === boardVersion && !gameOver && game.turn() === humanColor) {
      hintsUsed += 1;
      ground.setAutoShapes([hintArrow(uci)]);
    } // otherwise a move, undo or new game happened while it was thinking
  } catch (error) {
    console.error(error);
  } finally {
    hintThinking = false;
    renderHint();
  }
}

/** @type {import('../../engine/openings.js').OpeningBook | null} */
let openingBook = null;
// Loaded after the board, so the book isn't part of the first page load.
loadOpeningBook()
  .then((book) => {
    openingBook = book;
    renderOpening();
  })
  .catch((error) => console.error('Could not load the opening book', error));

/** Shows the opening being played, like "C50 · Italian Game" (#95). */
function renderOpening() {
  const opening = openingBook && openingAfterMoves(game.moves(), openingBook);
  openingElement.textContent = opening ? `${opening.eco} · ${opening.name}` : '';
}

/** Shows each player's captured pieces and lead beside them (#137). */
function renderMaterialDifference() {
  const summary = capturedSummary(game.states());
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

/**
 * Who won and how, for the game-over panel (QoL 10 of #95).
 * @returns {{ winner: ColorName | null, result: string, reason: string }}
 */
function gameOverSummary() {
  if (timeLoser) {
    return winnerSummary(OPPONENTS[timeLoser], 'on time');
  }
  if (resignedColor) {
    return winnerSummary(OPPONENTS[resignedColor], 'by resignation');
  }
  const { winner, drawReason } = game.status();
  if (winner) {
    return winnerSummary(winner, 'by checkmate');
  }
  const reason = drawReason ? DRAW_TEXTS[drawReason].replace(/^Draw /, '').replace(/\.$/, '') : '';
  return { winner: null, result: 'Draw', reason };
}

/**
 * @param {ColorName} winner
 * @param {string} reason
 */
function winnerSummary(winner, reason) {
  return { winner, result: `${COLOR_LABELS[winner]} wins`, reason };
}

function showGameOver() {
  const { winner, result, reason } = gameOverSummary();
  gameOverPanel.show({ result, reason, pgn: game.pgn(resultToken(winner)), onRematch: rematch });
}

/** Same mode and bot strength, colors swapped. */
function rematch() {
  if (mode === 'bot') {
    humanColor = OPPONENTS[humanColor];
    for (const button of byId('color-options').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.color === humanColor));
    }
  }
  startNewGame();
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
  renderHint();
  promotionPicker.close(); // no-op when closed; a pending choice resolves to null
  showGameOver();
}

function endOnTime() {
  timeLoser = clock.flagged();
  endGame();
  sounds.play('end');
}

/**
 * Asks the player which piece to promote to, with the picker on the board (#140).
 * @param {Key} square - The promotion square.
 * @returns {Promise<PromotionPiece | null>} The choice, or null if cancelled.
 */
function askPromotion(square) {
  return promotionPicker.ask({
    square,
    color: game.turn(),
    orientation: ground.state.orientation,
  });
}

/**
 * When the player picks up a piece that can't move because of check or a pin, blinks the king
 * so it doesn't just look broken (QoL 8 of #95). Only on that side's own turn: on the bot's
 * turn a pick-up is a premove.
 * @param {Key} square
 */
function onSelect(square) {
  const turn = game.turn();
  const piece = ground.state.pieces.get(square);
  if (gameOver || piece?.color !== turn || whoCanMove() !== turn || !game.whyNoMoves(square)) {
    return;
  }
  const king = [...ground.state.pieces].find(([, p]) => p.role === 'king' && p.color === turn);
  if (king) {
    alertKing(boardElement, king[0], ground.state.orientation);
  }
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
  const choice = await askPromotion(to);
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
    const uci = await bot.getBotMove(game.fen(), botLevel(botLvl, gameElo));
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
  const piecesBefore = pieceCount(game.fen());
  const clocksBefore = clock.snapshot();
  const result = game.move(from + to + promotion);
  if (result.ok === false) {
    console.error(result.error);
    syncBoard();
    return;
  }
  clockHistory.push(clocksBefore);
  syncBoard();
  const { status, inCheck } = game.status();
  sounds.play(
    soundForMove({
      uci: from + to + promotion,
      captured: pieceCount(game.fen()) < piecesBefore,
      inCheck,
      gameOver: status !== 'active',
    }),
  );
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

/**
 * @param {string} fen
 * @returns {number} How many pieces are on the board.
 */
function pieceCount(fen) {
  return fen.split(' ')[0].replace(/[^a-z]/gi, '').length;
}

function renderSoundButton() {
  const on = !sounds.isMuted();
  soundButton.textContent = on ? 'Sound on' : 'Sound off';
  soundButton.setAttribute('aria-pressed', String(on));
}

/** Plays the low-time beep once per side per game, when a running clock drops under 10 s. */
function warnLowTime() {
  for (const color of COLORS) {
    if (!lowTimeWarned.has(color) && clock.remaining(color) < LOW_TIME_MS) {
      lowTimeWarned.add(color);
      sounds.play('lowTime');
    }
  }
}

/**
 * Draws what depends on which side is at the bottom: the coordinates, and each player's row
 * (name, clock, material) on their own side of the board.
 */
function renderOrientation() {
  const bottom = ground.state.orientation;
  renderCoordinates(boardElement, bottom);
  boardElement.before(byId(`${OPPONENTS[bottom]}-row`));
  boardElement.after(byId(`${bottom}-row`));
}

/** Turns the board around without changing the game (QoL 11 of #95). */
function flipBoard() {
  // Chessground drops the selected piece when it turns the board; pick it up again (#151).
  const selected = ground.state.selected;
  ground.toggleOrientation();
  if (selected) {
    ground.selectSquare(selected);
  }
  promotionPicker.close(); // it was placed for the old orientation; the pawn goes back
  renderOrientation();
}

function whoCanMove() {
  // Against the bot I can always move my pieces: on the bot's turn Chessground takes it as a
  // premove (#139) and plays it once the bot has replied.
  return mode === 'pvp' ? game.turn() : humanColor;
}

function startNewGame() {
  gameOverPanel.close();
  clockHistory.length = 0;
  game = createGame();
  hintsUsed = 0;
  lowTimeWarned.clear();
  gameElo = botElo;
  opponentElement.textContent = mode === 'bot' ? opponentLabel(botLvl, gameElo) : '';
  gameId = gameId + 1;
  promotionPicker.close(); // a pending choice resolves to null and is discarded
  clock.reset(chosenTime);
  for (const color of COLORS) {
    clockElements[color].hidden = chosenTime.initialSeconds === Infinity;
  }
  gameOver = false;
  timeLoser = null;
  resignedColor = null;
  ground.cancelMove();
  ground.cancelPremove();
  // Clear a hint arrow before turning the board: Chessground redraws the whole board when the
  // orientation changes, and an arrow cleared only afterwards stays on screen.
  ground.setAutoShapes([]);
  ground.set({
    orientation: mode === 'bot' ? humanColor : 'white',
    premovable: { enabled: mode === 'bot' },
  });
  renderOrientation();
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
  return game.moves().length - plies >= firstHumanPly - 1 ? plies : 0;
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
  promotionPicker.close();
  gameOverPanel.close();
  ground.cancelMove();
  ground.cancelPremove();
  game.undo(plies);
  gameOver = false;
  // Both clocks go back to their times before the undone moves (#138), then mine runs again.
  const [times] = clockHistory.splice(clockHistory.length - plies);
  if (times) {
    clock.restore(times);
  }
  clock.start(humanColor);
  syncBoard();
  renderStatus();
}

function resignGame() {
  if (!gameOver) {
    // In bot mode only the human can press Resign, even on the bot's turn.
    resignedColor = mode === 'bot' ? humanColor : game.turn();
    endGame();
    sounds.play('end');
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

/** @returns {Storage | undefined} sessionStorage, or undefined where the browser blocks it. */
function sessionStorageOrUndefined() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function renderElo() {
  eloSlider.value = String(botElo);
  eloValue.textContent = String(botElo);
}

eloSlider.min = String(ELO_RANGE.min);
eloSlider.max = String(ELO_RANGE.max);
renderElo();
eloSlider.addEventListener('input', () => {
  botElo = clampElo(Number(eloSlider.value));
  eloValue.textContent = String(botElo);
});
eloSlider.addEventListener('change', () => {
  saveElo(sessionStorageOrUndefined(), botElo);
  // Playing at a chosen Elo: start again at the new strength, like picking another level.
  if (mode === 'bot' && botLvl === 'elo') {
    startNewGame();
  }
});

// Resigning takes two clicks, so it can't happen by accident (QoL 14 of #95).
const resignConfirm = createConfirmButton(resignGameButton, {
  label: 'Resign',
  confirmLabel: 'Confirm resign?',
  onConfirm: resignGame,
});
undoButton.addEventListener('click', undoMove);
hintButton.addEventListener('click', showHint);

setInterval(() => {
  renderClocks();
  if (!gameOver) {
    warnLowTime();
  }
  if (!gameOver && clock.flagged()) {
    endOnTime();
  }
}, TICK_MS);

const timeSelect = /** @type {HTMLSelectElement} */ (byId('time-control'));
timeSelect.append(...TIME_CONTROLS.map(({ id, label }) => new Option(label, id)));
timeSelect.value = chosenTime.id;
timeSelect.addEventListener('change', () => {
  chosenTime = timeControl(timeSelect.value);
  saveTimeControl(sessionStorageOrUndefined(), chosenTime.id);
  startNewGame();
});

byId('flip').addEventListener('click', flipBoard);
document.addEventListener('keydown', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
  if ((event.key === 'f' || event.key === 'F') && !typing && !event.ctrlKey && !event.metaKey) {
    flipBoard();
  }
});

soundButton.addEventListener('click', () => {
  sounds.setMuted(!sounds.isMuted());
  renderSoundButton();
});
renderSoundButton();

newGameButton.addEventListener('click', startNewGame);
startNewGame();

// The guest entry starts a game against the computer.
if (new URLSearchParams(location.search).get('mode') === 'bot') {
  /** @type {HTMLButtonElement | null} */
  const easyBotButton = document.querySelector('[data-mode="bot"][data-level="easy"]');
  easyBotButton?.click();
}
