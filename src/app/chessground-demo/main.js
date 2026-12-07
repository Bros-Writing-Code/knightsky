// @ts-check
/// <reference types="vite/client" />
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';
import { getProfile, initAuth, onSessionDeleted } from '../../atproto/auth.js';
import { ELO_RANGE, createStockfishBot } from '../../bot/stockfish.js';
import { loadOpeningBook, openingAfterMoves } from '../../engine/index.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { renderCoordinates } from '../board/coordinates.js';
import { createGameOverPanel, resultToken } from '../board/gameOver.js';
import { alertKing } from '../board/kingAlert.js';
import { capturedSummary, renderMaterial } from '../board/material.js';
import { createPromotionPicker } from '../board/promotion.js';
import { createSoundPlayer, isCastling, soundForMove, unlockOnGesture } from '../board/sounds.js';
import { botLevel, clampElo, loadElo, opponentLabel, saveElo } from './botStrength.js';
import { COLORS, createClock, lowTimeBeeps } from './clock.js';
import { createGame, loadGame } from './game.js';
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
/** @type {Record<string, string>} */
const PHASE_TEXTS = {
  waiting: 'waiting for them to accept',
  myTurn: 'your move',
  theirTurn: 'their move',
  sending: 'sending your move',
  ended: 'game over',
};
/** @type {Record<string, string>} */
const REASON_TEXTS = {
  wrongTurn: 'it was not their turn',
  badPrev: 'the move history does not match',
  illegalMove: 'the move is illegal',
  badFEN: 'the position does not match the moves',
  noDrawOffer: 'no draw was offered',
  badClock: 'the clock does not add up',
};
/** @type {Record<string, string>} */
const RESULT_TEXTS = { win: 'You win', loss: 'You lose', draw: 'Draw' };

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
const newGameButton = /** @type {HTMLButtonElement} */ (byId('new-game'));
const resignGameButton = /** @type {HTMLButtonElement} */ (byId('resign'));
const undoButton = /** @type {HTMLButtonElement} */ (byId('undo'));
const hintButton = /** @type {HTMLButtonElement} */ (byId('hint'));
const timeSelect = /** @type {HTMLSelectElement} */ (byId('time-control'));
const flipButton = /** @type {HTMLButtonElement} */ (byId('flip'));
/** True while flipBoard() picks the selected piece up again, so onSelect stays quiet. */
let flipping = false;
/** Both clocks before each move of this game, so Undo can put the times back (#138). */
/** @type {Record<ColorName, number>[]} */
const clockHistory = [];
let hintsUsed = 0;
let hintThinking = false;
/** Bumped every time the board is redrawn, so a hint can tell it is still for this position. */
let boardVersion = 0;
/** The position syncBoard() last drew; '' forces the next draw to count as a new position. */
let shownFen = '';
const onlineSection = byId('online');
const onlineList = byId('online-games');
const onlineEmpty = byId('online-empty');
const onlineNotice = byId('online-notice');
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
/** @type {"bot" | "pvp" | "online"} */
let mode = 'pvp';
/** @type {ReturnType<typeof import('../online/onlineGames.js').createOnlineGames> | null} */
let online = null;
/** The game ID of the online game on the board, while `mode` is online. */
let onlineGameId = '';
/** Online games with an opponent move the player has not opened yet. */
const unread = new Set();
/** @type {Map<string, string>} DID → "@handle", filled as profiles arrive */
const names = new Map();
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
/** @type {Set<import('./clock.js').ColorName>} Sides already warned about low time. */
const lowTimeWarned = new Set();

/** Makes the board match the game. */
function syncBoard() {
  const turn = game.turn();
  const dests = /** @type {Map<Key, Key[]>} */ (game.legalMoves());
  const lastMove = /** @type {Key[] | undefined} */ (game.lastMove());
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
  // A hint arrow, or a hint still being worked out, is only for the position it was given in. A
  // redraw of the same position (e.g. a drag that was refused) keeps it (#192).
  if (game.fen() !== shownFen) {
    shownFen = game.fen();
    boardVersion += 1;
    ground.setAutoShapes([]);
  }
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
    // Online games are untimed until the AT clock lands (#64, #65).
    clockElements[color].textContent = mode === 'online' ? '' : formatTime(clock.remaining(color));
  }
}

/** @returns {string} The status line text for the current situation. */
function statusText() {
  if (mode === 'online') {
    const view = online?.get(onlineGameId);
    return view ? onlineStatusText(view) : '';
  }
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
  const pgn = game.pgn(resultToken(winner), pgnPlayers());
  gameOverPanel.show({ result, reason, pgn, onRematch: rematch });
}

/**
 * The White and Black names for Copy PGN's tags (#193): "You" and the bot against the bot,
 * "White" and "Black" otherwise. Online games will use the players' handles (#179).
 *
 * @returns {import('./game.js').PgnPlayers}
 */
function pgnPlayers() {
  if (mode !== 'bot') {
    return { white: 'White', black: 'Black' };
  }
  const bot = opponentLabel(botLvl, gameElo).replace(/^vs /, '');
  return humanColor === 'white' ? { white: 'You', black: bot } : { white: bot, black: 'You' };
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
  ground.setAutoShapes([]); // a hint arrow means nothing once the game is over (#192)
  resignConfirm.reset();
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
async function askPromotion(square) {
  // The picker is placed for this orientation, so the board can't turn while it's open (#192).
  flipButton.disabled = true;
  try {
    return await promotionPicker.ask({
      square,
      color: game.turn(),
      orientation: ground.state.orientation,
    });
  } finally {
    flipButton.disabled = false;
  }
}

/**
 * When the player picks up a piece that can't move because of check or a pin, blinks the king
 * and plays the refused sound, so it doesn't just look broken (QoL 8 of #95). Only on that
 * side's own turn: on the bot's turn a pick-up is a premove.
 * @param {Key} square
 */
function onSelect(square) {
  const turn = game.turn();
  const piece = ground.state.pieces.get(square);
  const quiet = flipping || gameOver || piece?.color !== turn || whoCanMove() !== turn;
  if (quiet || !game.whyNoMoves(square)) {
    return;
  }
  const king = [...ground.state.pieces].find(([, p]) => p.role === 'king' && p.color === turn);
  if (king) {
    alertKing(boardElement, king[0], ground.state.orientation);
  }
  sounds.play('refused');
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
  if (mode === 'online') {
    resignConfirm.reset(); // my own move cancels a half-finished resign here too (#192 review)
    // The store shows the move at once; redraw afterwards in case it refused or the write failed.
    online?.move(onlineGameId, from + to + promotion).then(renderOnlineGame);
    return;
  }
  if (clock.flagged()) {
    syncBoard();
    endOnTime();
    return;
  }
  const fenBefore = game.fen();
  const mover = game.turn();
  const clocksBefore = clock.snapshot();
  const result = game.move(from + to + promotion);
  if (result.ok === false) {
    console.error(result.error);
    syncBoard();
    return;
  }
  clockHistory.push(clocksBefore);
  if (mode !== 'bot' || mover === humanColor) {
    resignConfirm.reset(); // my own move cancels a half-finished resign; the bot's reply doesn't
  }
  syncBoard();
  const { status, inCheck } = game.status();
  sounds.play(
    soundForMove({
      uci: from + to + promotion,
      captured: pieceCount(game.fen()) < pieceCount(fenBefore),
      castled: isCastling(fenBefore, from + to),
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

/** Plays the low-time beep when the player's clock (both in Player vs Player) drops under 10 s. */
function warnLowTime() {
  const watched = mode === 'bot' ? [humanColor] : COLORS;
  if (lowTimeBeeps(clock.remaining, lowTimeWarned, watched).length > 0) {
    sounds.play('lowTime');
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
  if (flipButton.disabled) {
    return; // the promotion picker is open
  }
  // Chessground drops the selected piece when it turns the board; pick it up again (#151),
  // quietly: it is the same piece, so no blink or sound (#192).
  const selected = ground.state.selected;
  ground.toggleOrientation();
  if (selected) {
    flipping = true;
    ground.selectSquare(selected);
    // Chessground reports the selection 1 ms later; this timer is queued after its own, so the
    // guard is still on when onSelect runs, and off again right after.
    setTimeout(() => {
      flipping = false;
    }, 1);
  }
  renderOrientation();
}

function whoCanMove() {
  if (mode === 'online') {
    const view = online?.get(onlineGameId);
    return view?.phase === 'myTurn' ? view.myColor : undefined;
  }
  // Against the bot I can always move my pieces: on the bot's turn Chessground takes it as a
  // premove (#139) and plays it once the bot has replied.
  return mode === 'pvp' ? game.turn() : humanColor;
}

/** Starts a local game in the current mode; leaving an online game falls back to Player vs Player. */
function startNewGame() {
  if (mode === 'online') {
    mode = 'pvp';
    pressModeButton(modeOptions.querySelector('[data-mode="pvp"]'));
  }
  gameElo = botElo;
  showGame(createGame(), mode === 'bot' ? humanColor : 'white');
  renderOnlineList(); // no online game is current any more
  if (mode === 'bot' && game.turn() !== humanColor) {
    playBotMove();
  }
}

/**
 * Puts a game on the board, discarding anything pending from the previous one.
 *
 * @param {ReturnType<typeof createGame>} next
 * @param {ColorName} orientation the side at the bottom
 */
function showGame(next, orientation) {
  gameOverPanel.close();
  clockHistory.length = 0;
  game = next;
  hintsUsed = 0;
  lowTimeWarned.clear();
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
  newGameButton.disabled = mode === 'online';
  renderResignButton();
  timeSelect.disabled = mode === 'online'; // an online game's clock is agreed in the invite
  ground.cancelMove();
  ground.cancelPremove();
  // Clear a hint arrow before turning the board: Chessground redraws the whole board when the
  // orientation changes, and an arrow cleared only afterwards stays on screen.
  ground.setAutoShapes([]);
  ground.set({ orientation, premovable: { enabled: mode === 'bot' } });
  renderOrientation();
  shownFen = ''; // a new game, even from the same position, drops the old game's hint
  resignConfirm.reset();
  syncBoard();
  renderStatus();
  renderClocks();
}

/** @param {Element | null} selected the mode button to mark pressed; null for an online game */
function pressModeButton(selected) {
  for (const button of modeOptions.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button === selected));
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
  resignConfirm.reset();
  gameOver = false;
  // Both clocks go back to their times before the undone moves (#138), then mine runs again.
  // clockHistory has one entry per move played here, and undoPlies() never goes past them.
  clock.restore(clockHistory.splice(clockHistory.length - plies)[0]);
  clock.start(humanColor);
  syncBoard();
  renderStatus();
}

/** @param {string} did @returns {string} "@handle" once the profile arrives, the DID until then */
function nameOf(did) {
  if (!names.has(did)) {
    names.set(did, did);
    getProfile(did)
      .then(({ handle }) => {
        names.set(did, `@${handle}`);
        renderOnlineList();
        renderStatus();
      })
      .catch(console.error);
  }
  return /** @type {string} */ (names.get(did));
}

/**
 * The status line of an online game. The opponent's rejection message is untrusted, so it is only
 * ever set as text.
 *
 * @param {import('../online/onlineGames.js').OnlineGame} view
 */
function onlineStatusText(view) {
  const name = nameOf(view.opponentDid);
  if (view.outcome) {
    const how = view.outcome.termination.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    return `${RESULT_TEXTS[view.outcome.result]} by ${how}.`;
  }
  const notes = [];
  if (view.rejection) {
    const { reason, message } = view.rejection;
    const quote = message ? ` "${message}"` : '';
    notes.push(`${name} rejected your move: ${REASON_TEXTS[reason] ?? reason}.${quote}`);
  }
  if (view.error) {
    notes.push(`Your move was not sent: ${view.error.message}.`);
  }
  notes.push(
    {
      waiting: `Waiting for ${name} to accept.`,
      myTurn: 'Your move.',
      theirTurn: `Waiting for ${name} to move.`,
      sending: 'Sending your move…',
    }[view.phase] ?? '',
  );
  if (view.refused) {
    notes.push(`You rejected ${name}'s last update: ${REASON_TEXTS[view.refused]}.`);
  }
  if (view.drawOffered) {
    notes.push(`${name} offers a draw; moving declines it.`);
  }
  return notes.join(' ');
}

/** @param {string} id the game ID of the online game to put on the board */
function openOnlineGame(id) {
  const view = online?.get(id);
  if (!view) {
    return;
  }
  mode = 'online';
  onlineGameId = id;
  unread.delete(id);
  pressModeButton(null);
  showGame(loadGame(view.pgn), view.myColor);
  renderOnlineList();
}

/** Redraws the online game on the board after it changed. */
function renderOnlineGame() {
  const view = online?.get(onlineGameId);
  if (mode !== 'online' || !view) {
    return;
  }
  game = loadGame(view.pgn);
  syncBoard();
  renderStatus();
  renderResignButton();
}

/** Resign is enabled in local games, and in online games while my turn or theirs (canResign). */
function renderResignButton() {
  resignGameButton.disabled = mode === 'online' && !online?.get(onlineGameId)?.canResign;
}

/** Lists the online games, keeping keyboard focus on the same game across redraws. */
function renderOnlineList() {
  onlineSection.hidden = !online;
  const views = online?.list() ?? [];
  const focused = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.gameId;
  onlineEmpty.hidden = views.length > 0;
  onlineList.replaceChildren(
    ...views.map((view) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.gameId = view.gameId;
      const isNew = unread.has(view.gameId) ? ' (new move)' : '';
      button.textContent = `${nameOf(view.opponentDid)}: ${PHASE_TEXTS[view.phase]}${isNew}`;
      if (mode === 'online' && view.gameId === onlineGameId) {
        button.setAttribute('aria-current', 'true');
      }
      button.addEventListener('click', () => openOnlineGame(view.gameId));
      const item = document.createElement('li');
      item.append(button);
      return item;
    }),
  );
  if (focused) {
    /** @type {HTMLElement | null} */ (
      onlineList.querySelector(`[data-game-id="${CSS.escape(focused)}"]`)
    )?.focus();
  }
}

/**
 * @param {string} id
 * @param {'moved' | 'updated'} kind
 */
function onOnlineChange(id, kind) {
  const showing = mode === 'online' && id === onlineGameId;
  const view = online?.get(id);
  if (kind === 'moved' && view) {
    if (!showing) {
      unread.add(id);
    }
    onlineNotice.textContent = `${nameOf(view.opponentDid)} moved${showing ? '' : ' in another game'}.`;
  }
  if (showing) {
    renderOnlineGame();
  }
  renderOnlineList();
}

/**
 * @param {string | null} id
 * @param {import('../../atproto/pds.js').CodedError} error
 */
function onOnlineError(id, error) {
  console.error(id, error);
  if (id === null && error.code === 'NetworkError') {
    onlineNotice.textContent = 'Lost the connection to Bluesky. Reconnecting…';
  }
}

/** Starts watching the signed-in player's online games. */
async function startOnline() {
  stopOnline();
  const signedIn = session;
  if (!signedIn) {
    return;
  }
  // Loaded on sign-in only, so the Jetstream and lexicon code stays out of the first load.
  const [{ createOnlineGames }, { createRecordWriter }] = await Promise.all([
    import('../online/onlineGames.js'),
    import('../../atproto/records.js'),
  ]);
  if (session !== signedIn || online) {
    return; // signed out, or started again, while loading
  }
  online = createOnlineGames({
    myDid: signedIn.sub,
    writer: createRecordWriter(signedIn),
    onChange: onOnlineChange,
    onError: onOnlineError,
  });
  renderOnlineList();
}

function stopOnline() {
  online?.stop();
  online = null;
  unread.clear();
  onlineNotice.textContent = '';
  if (mode === 'online') {
    startNewGame();
  }
  renderOnlineList();
}

function resignGame() {
  if (mode === 'online') {
    ground.stop();
    online?.resign(onlineGameId).then((result) => {
      if (!result.ok) {
        onlineNotice.textContent = `Could not resign: ${result.error}.`;
      }
      renderOnlineGame(); // re-syncs the board and the button
    });
    return;
  }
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

  pressModeButton(button);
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
  if (mode === 'bot' && botLvl === 'elo') {
    applyBeforeFirstMove();
  }
});

/**
 * A new Elo or time control is saved for the next New game or Rematch; before the first move of
 * this game it applies at once, so the choice never throws away a game in progress (#192).
 */
function applyBeforeFirstMove() {
  if (mode !== 'online' && !gameOver && game.moves().length === 0) {
    startNewGame();
  }
}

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

timeSelect.append(...TIME_CONTROLS.map(({ id, label }) => new Option(label, id)));
timeSelect.value = chosenTime.id;
timeSelect.addEventListener('change', () => {
  chosenTime = timeControl(timeSelect.value);
  saveTimeControl(sessionStorageOrUndefined(), chosenTime.id);
  applyBeforeFirstMove();
});

flipButton.addEventListener('click', flipBoard);
document.addEventListener('keydown', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
  if ((event.key === 'f' || event.key === 'F') && !typing && !event.ctrlKey && !event.metaKey) {
    flipBoard();
  }
});

// iOS Safari only starts audio inside a tap, so get it ready on taps until it runs (#192).
unlockOnGesture(sounds, document);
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

// Sign-in happens on the login page; a session restored here turns on online games.
/** @type {Awaited<ReturnType<typeof initAuth>>} */
let session;

initAuth()
  .then((restored) => {
    session = restored;
    startOnline();
  })
  .catch((error) => console.error('Could not restore the session', error));

onSessionDeleted((sub) => {
  if (session?.sub === sub) {
    session = undefined;
    stopOnline();
  }
});
