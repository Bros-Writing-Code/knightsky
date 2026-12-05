// @ts-check
/// <reference types="vite/client" />
import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';
import { getProfile, initAuth, signIn, signOut, onSessionDeleted } from '../../atproto/auth.js';
import { createStockfishBot } from '../../bot/stockfish.js';
import { COLORS, createClock } from './clock.js';
import { createGame, loadGame } from './game.js';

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
  badTermination: 'the game end does not match the board',
};
/** @type {Record<string, string>} */
const RESULT_TEXTS = { win: 'You win', loss: 'You lose', draw: 'Draw' };

/**
 * @param {string} id
 * @returns {HTMLElement} The element, which index.html always provides.
 */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const promotionDialog = /** @type {HTMLDialogElement} */ (byId('promotion-dialog'));
const statusElement = byId('status');
const boardElement = byId('board');
const resignDialog = /** @type {HTMLDialogElement} */ (byId('resign-dialog'));
const newGameButton = /** @type {HTMLButtonElement} */ (byId('new-game'));
const resignGameButton = /** @type {HTMLButtonElement} */ (byId('resign'));
const onlineSection = byId('online');
const onlineList = byId('online-games');
const onlineEmpty = byId('online-empty');
const onlineNotice = byId('online-notice');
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
/** @type {Key[] | undefined} */
let lastMove;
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
/** @type {"easy" | "medium" | "hard" | "max"} */
let botLvl = 'easy';
/** @type {ColorName | "white" | "black"} */
let humanColor = 'white';
/** @type {number} */
let gameId = 0;

const ground = Chessground(boardElement, {
  orientation: 'white',
  movable: { free: false, events: { after: onMove } },
  premovable: { enabled: false },
});

/** Makes the board match the game. */
function syncBoard() {
  const turn = game.turn();
  const dests = /** @type {Map<Key, Key[]>} */ (game.legalMoves());
  ground.set({
    fen: game.fen(),
    turnColor: turn,
    check: game.status().inCheck,
    lastMove,
    movable: { color: whoCanMove(), dests },
  });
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

function renderStatus() {
  statusElement.textContent = statusText();
}

function endGame() {
  clock.stop();
  ground.stop();
  gameOver = true;
  renderStatus();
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
  bot ??= createStockfishBot();
  try {
    const uci = await bot.getBotMove(game.fen(), botLvl);
    if (thisGame !== gameId || gameOver) {
      return;
    } // new game or game ended while thinking
    play(
      /** @type {Key} */ (uci.slice(0, 2)),
      /** @type {Key} */ (uci.slice(2, 4)),
      /** @type {PromotionPiece | ''} */ (uci.slice(4)),
    );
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
    // The store shows the move at once; redraw afterwards in case it refused or the write failed.
    online?.move(onlineGameId, from + to + promotion).then(renderOnlineGame);
    return;
  }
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
  lastMove = [from, to];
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
  if (mode === 'online') {
    const view = online?.get(onlineGameId);
    return view?.phase === 'myTurn' ? view.myColor : undefined;
  }
  if (mode === 'pvp') {
    return game.turn();
  }
  if (game.turn() === humanColor) {
    return humanColor;
  }
  return undefined;
}

/** Starts a local game in the current mode; leaving an online game falls back to Player vs Player. */
function startNewGame() {
  if (mode === 'online') {
    mode = 'pvp';
    pressModeButton(modeOptions.querySelector('[data-mode="pvp"]'));
  }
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
  game = next;
  gameId = gameId + 1;
  promotionDialog.close(); // a pending choice resolves to null and is discarded
  resignDialog.close(); // a pending confirmation is discarded
  clock.reset();
  gameOver = false;
  timeLoser = null;
  resignedColor = null;
  lastMove = /** @type {Key[] | undefined} */ (game.lastMove());
  newGameButton.disabled = mode === 'online';
  renderResignButton();
  ground.cancelMove();
  ground.set({ orientation });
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
    const why =
      view.error.code === 'NotImplemented'
        ? 'online moves are not available yet'
        : view.error.message;
    notes.push(`Your move was not sent: ${why}.`);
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
  lastMove = /** @type {Key[] | undefined} */ (game.lastMove());
  syncBoard();
  renderStatus();
  renderResignButton();
}

/** Resign is available in local games, and in online games in play (see canResign). */
function renderResignButton() {
  resignGameButton.disabled = mode === 'online' && !online?.get(onlineGameId)?.canResign;
  if (resignGameButton.disabled) {
    resignDialog.close(); // a pending confirmation no longer applies
  }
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
  resignDialog.close(); // a pending confirmation is discarded
  if (mode === 'online') {
    startNewGame();
  }
  renderOnlineList();
}

function resignGame() {
  if (mode === 'online') {
    // Online resignation is final and visible to the opponent, so ask first.
    const id = onlineGameId;
    resignDialog.returnValue = '';
    resignDialog.addEventListener(
      'close',
      () => {
        if (
          resignDialog.returnValue !== 'resign' ||
          mode !== 'online' ||
          onlineGameId !== id ||
          !online
        ) {
          return;
        }
        ground.stop();
        online.resign(id).then((result) => {
          if (!result.ok) {
            const why =
              result.code === 'NotImplemented'
                ? 'online resign is not available yet'
                : result.error;
            onlineNotice.textContent = `Could not resign: ${why}.`;
          }
          renderOnlineGame(); // re-syncs the board and the button
        });
      },
      { once: true },
    );
    resignDialog.showModal();
    return;
  }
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

resignGameButton.addEventListener('click', resignGame);

setInterval(() => {
  renderClocks();
  if (!gameOver && clock.flagged()) {
    endOnTime();
  }
}, TICK_MS);

newGameButton.addEventListener('click', startNewGame);
startNewGame();

const loginForm = /** @type {HTMLFormElement} */ (byId('login-form'));
const accountElement = byId('account');
const loginError = byId('login-error');
/** @type {Awaited<ReturnType<typeof initAuth>>} */
let session;

/** @param {unknown} error */
function showLoginError(error) {
  loginError.textContent = `Sign in failed: ${error instanceof Error ? error.message : error}`;
}

async function renderAccount() {
  loginForm.hidden = Boolean(session);
  accountElement.hidden = !session;
  if (!session) {
    return;
  }
  const did = session.sub;
  byId('account-did').textContent = did; // shown until the profile arrives, or if the lookup fails
  try {
    const { displayName, handle } = await getProfile(did);
    if (session?.sub === did) {
      byId('account-did').textContent = displayName ? `${displayName} (@${handle})` : `@${handle}`;
    }
  } catch (error) {
    console.error(error);
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.textContent = '';
  try {
    await signIn(String(new FormData(loginForm).get('handle')).trim());
  } catch (error) {
    showLoginError(error);
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    if (session) {
      await signOut(session); // always deletes the session even on a failure.
    }
    session = undefined;
  } catch (error) {
    showLoginError(error);
  }
  stopOnline();
  renderAccount();
});

initAuth()
  .then((restored) => {
    session = restored;
  })
  .catch(showLoginError)
  .finally(() => {
    renderAccount();
    startOnline();
  });

onSessionDeleted((sub) => {
  if (session?.sub === sub) {
    session = undefined;
    stopOnline();
    renderAccount();
  }
});
