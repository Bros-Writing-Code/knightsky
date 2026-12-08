// @ts-check
// DOM for the My games screen. The logic lives in myGamesModel.js; this file only draws it.
import {
  CORRESPONDENCE_PER_PAGE,
  DEFAULT_MAX_CORRESPONDENCE_PAGES,
  URGENT_MS,
  boardSquares,
  cardsThatFit,
  formatClock,
  pageCount,
  rangeLabel,
  sortCorrespondence,
  timeLeftLabel,
  wrapIndex,
} from './myGamesModel.js';

/** @type {Record<string, string>} */
const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
/** @type {Record<string, string>} */
const PIECE_NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const AVATAR_COLORS = ['#6B4E9E', '#8A5A2B', '#436B28', '#2F6A7A', '#7A2F4F', '#3D5A99', '#8A3D6B'];
const TICK_MS = 1000;

/**
 * Creates an element with attributes and children.
 * @param {string} tag
 * @param {Record<string, string | boolean>} [attrs] `false` leaves the attribute out.
 * @param {(Node | string)[]} [children]
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== false) {
      node.setAttribute(key, value === true ? '' : value);
    }
  }
  node.append(...children);
  return node;
}

/**
 * Picks a stable avatar colour from a handle, so a player keeps their colour.
 * @param {string} handle
 */
export function avatarColor(handle) {
  let hash = 0;
  for (const char of handle) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** @param {import('./myGamesModel.js').Opponent} opponent */
function avatar(opponent) {
  const node = el('span', { class: 'avatar', 'aria-hidden': 'true' }, [
    opponent.name.charAt(0).toUpperCase(),
  ]);
  node.style.background = avatarColor(opponent.handle);
  return node;
}

/**
 * A read-only mini board. Screen readers get one summary label, not 64 squares.
 * @param {{ fen: string, yourColor: 'white' | 'black', lastMove?: string[] }} game
 * @param {string} label
 * @param {'large' | 'small'} size
 */
function miniBoard(game, label, size) {
  const board = el('div', { class: `mini-board ${size}`, role: 'img', 'aria-label': label });
  for (const square of boardSquares(game.fen, game.yourColor, game.lastMove)) {
    const cell = el('span', { class: `sq ${square.light ? 'light' : 'dark'}` });
    if (square.highlighted) {
      cell.classList.add('last');
    }
    if (square.piece) {
      const white = square.piece === square.piece.toUpperCase();
      const kind = square.piece.toLowerCase();
      cell.classList.add(white ? 'white-piece' : 'black-piece');
      // U+FE0E keeps the glyph as text, so iOS does not draw it as an emoji.
      cell.textContent = `${GLYPHS[kind]}︎`;
      cell.title = `${white ? 'White' : 'Black'} ${PIECE_NAMES[kind]} on ${square.name}`;
    }
    board.append(cell);
  }
  return board;
}

/**
 * @param {import('./myGamesModel.js').LiveGame} game
 * @param {number} index
 * @param {number} total
 */
function liveCard(game, index, total) {
  const theirClock = el('span', { class: 'clock', 'data-clock': 'theirs' }, [
    formatClock(game.theirClockMs),
  ]);
  const yourClock = el('span', { class: 'clock', 'data-clock': 'yours' }, [
    formatClock(game.yourClockMs),
  ]);
  if (!game.phaseLabel && game.yourClockMs !== null && game.theirClockMs !== null) {
    const running =
      game.running === undefined
        ? game.yourTurn
          ? game.yourColor
          : game.yourColor === 'white'
            ? 'black'
            : 'white'
        : game.running;
    yourClock.classList.toggle('running', running === game.yourColor);
    theirClock.classList.toggle('running', running !== null && running !== game.yourColor);
  }

  return el(
    'article',
    {
      class: 'live-card',
      'aria-roledescription': 'slide',
      'aria-label': `Live game ${index + 1} of ${total} against ${game.opponent.name}`,
    },
    [
      miniBoard(game, `Live position against ${game.opponent.name}`, 'large'),
      el('div', { class: 'live-info' }, [
        el('span', { class: 'meta' }, [`${game.control} · move ${game.moveNumber}`]),
        el('div', { class: 'player-row' }, [
          avatar(game.opponent),
          el('div', { class: 'player-text' }, [
            el('strong', {}, [game.opponent.name]),
            el('span', {}, [game.opponent.handle ? `@${game.opponent.handle}` : '']),
          ]),
          theirClock,
        ]),
        el('div', { class: `player-row you${game.yourTurn ? ' to-move' : ''}` }, [
          el('span', { class: 'avatar you-avatar', 'aria-hidden': 'true' }, ['Y']),
          el('div', { class: 'player-text' }, [
            el('strong', {}, ['You']),
            el('span', {}, [
              game.phaseLabel ?? (game.yourTurn ? 'Your move' : 'Waiting for their move'),
            ]),
          ]),
          yourClock,
        ]),
        el('a', { class: 'button primary', href: game.href }, ['Back to the board']),
      ]),
    ],
  );
}

/** @param {import('./myGamesModel.js').CorrespondenceGame} game */
function correspondenceCard(game) {
  const urgent = game.msLeft !== null && game.msLeft < URGENT_MS;
  return el('li', {}, [
    el('a', { class: `corr-card${urgent ? ' urgent' : ''}`, href: game.href }, [
      miniBoard(game, `Current position against ${game.opponent.name}`, 'small'),
      el('div', { class: 'player-row' }, [
        avatar(game.opponent),
        el('div', { class: 'player-text' }, [
          el('strong', {}, [game.opponent.name]),
          el('span', {}, [game.lastMoveText]),
        ]),
      ]),
      el('div', { class: 'corr-status' }, [
        el('span', { class: `badge${game.yourTurn ? ' mine' : ''}` }, [
          game.phaseLabel ?? (game.yourTurn ? 'Your move' : 'Their move'),
        ]),
        el('span', { class: 'time-left' }, [timeLeftLabel(game.msLeft)]),
      ]),
    ]),
  ]);
}

/**
 * @param {'Previous' | 'Next'} direction
 * @param {string} what e.g. 'live game'
 */
function arrowButton(direction, what) {
  const path = direction === 'Previous' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6';
  const button = el('button', {
    type: 'button',
    class: 'icon-button',
    'aria-label': `${direction} ${what}`,
  });
  button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;
  return button;
}

/**
 * The Start a game card.
 * @param {(() => void) | undefined} onChallenge opens the challenge modal; without it the button
 *   only says the modal is not available.
 */
function startCard(onChallenge) {
  const note = el('p', { class: 'muted small', role: 'status' });
  const challenge = el('button', { type: 'button', class: 'start-option' }, [
    el('strong', {}, ['Challenge a player']),
  ]);
  challenge.addEventListener('click', () => {
    if (onChallenge) {
      onChallenge();
    } else {
      note.textContent = 'The challenge modal is not available here.';
    }
  });
  return el('div', { class: 'start-card' }, [
    el('h3', {}, ['Start a game']),
    challenge,
    // The Play screen's game against the computer (#210, ADR 0017).
    el('a', { class: 'start-option', href: '../play.html?mode=bot' }, [
      el('strong', {}, ['Play the computer']),
    ]),
    note,
  ]);
}

/** Shown in place of the live carousel when nothing is live. */
function emptyLive() {
  // The design leaves this state open; this wording is a placeholder for the team to decide on.
  return el('div', { class: 'live-empty' }, [
    el('p', {}, ['No live games right now.']),
    el('p', { class: 'muted' }, ['Challenge a player or play the computer to start one.']),
  ]);
}

/**
 * One dot button per live game; the current one is marked with aria-current.
 * @param {import('./myGamesModel.js').LiveGame[]} live
 * @param {number} current
 * @param {(index: number) => void} pick
 */
function liveDots(live, current, pick) {
  return live.map((game, i) => {
    const dot = el(
      'button',
      {
        type: 'button',
        class: 'dot',
        'aria-label': `Show game against ${game.opponent.name}`,
        'aria-current': i === current ? 'true' : false,
      },
      [el('span', { 'aria-hidden': 'true' })],
    );
    dot.addEventListener('click', () => pick(i));
    return dot;
  });
}

/**
 * The Live now section: one live game at a time, with arrows and dots when there are more.
 * @param {import('./myGamesModel.js').LiveGame[]} live
 * @param {(() => void) | undefined} onChallenge
 * @returns {{ section: HTMLElement, redrawClocks: () => void }}
 */
function liveSection(live, onChallenge) {
  let index = 0;
  const slot = el('div', { class: 'live-slot', 'aria-live': 'polite' });
  const dots = el('div', { class: 'dots' });
  const position = el('span', { class: 'pos' });
  const prev = arrowButton('Previous', 'live game');
  const next = arrowButton('Next', 'live game');
  const controls = el('div', { class: 'carousel-controls' }, [prev, dots, next, position]);
  controls.hidden = live.length < 2;

  /** @param {number} target */
  function show(target) {
    index = wrapIndex(target, live.length);
    slot.replaceChildren(liveCard(live[index], index, live.length));
    dots.replaceChildren(...liveDots(live, index, show));
    position.textContent = `${index + 1} of ${live.length}`;
  }
  prev.addEventListener('click', () => show(index - 1));
  next.addEventListener('click', () => show(index + 1));

  const carousel = el(
    'div',
    {
      class: 'live-carousel',
      role: 'group',
      'aria-roledescription': 'carousel',
      'aria-label': 'Live games',
    },
    [slot, controls],
  );
  if (live.length) {
    show(0);
  }

  const section = el('section', { 'aria-labelledby': 'live-title' }, [
    el('div', { class: 'section-head' }, [
      el('h1', { id: 'live-title' }, ['Live now']),
      el('span', { class: 'live-count' }, [
        el('span', { class: 'pulse', 'aria-hidden': 'true' }),
        live.length === 1 ? '1 game' : `${live.length} games`,
      ]),
    ]),
    el('div', { class: 'live-row' }, [
      live.length ? carousel : emptyLive(),
      startCard(onChallenge),
    ]),
  ]);

  // Only the clock text changes, so focus on the controls stays put.
  function redrawClocks() {
    const shown = live[index];
    const yours = slot.querySelector('[data-clock="yours"]');
    const theirs = slot.querySelector('[data-clock="theirs"]');
    if (shown && yours && theirs) {
      yours.textContent = formatClock(shown.yourClockMs);
      theirs.textContent = formatClock(shown.theirClockMs);
      if (shown.running !== undefined) {
        yours.classList.toggle('running', !shown.phaseLabel && shown.running === shown.yourColor);
        theirs.classList.toggle(
          'running',
          !shown.phaseLabel && shown.running !== null && shown.running !== shown.yourColor,
        );
      }
    }
  }
  return { section, redrawClocks };
}

/**
 * The Correspondence section: cards sorted by urgency, one row at a time.
 * The row holds as many cards as fit, so narrow screens page through fewer at once.
 * @param {import('./myGamesModel.js').CorrespondenceGame[]} games
 * @param {number} maxPages Caps reachable games at maxPages full desktop pages, on every screen.
 * @returns {{ section: HTMLElement, stop: () => void }}
 */
function correspondenceSection(games, maxPages) {
  const sorted = sortCorrespondence(games);
  const reachable = Math.min(sorted.length, maxPages * CORRESPONDENCE_PER_PAGE);
  let perPage = CORRESPONDENCE_PER_PAGE;
  let page = 0;
  const list = el('ul', { class: 'corr-list', 'aria-label': 'Correspondence games' });
  const position = el('span', { class: 'pos', 'aria-live': 'polite' });
  const prev = arrowButton('Previous', 'page of correspondence games');
  const next = arrowButton('Next', 'page of correspondence games');
  const controls = el('div', { class: 'carousel-controls' }, [prev, position, next]);

  /** @param {number} target */
  function show(target) {
    const pages = pageCount(reachable, perPage);
    page = wrapIndex(target, pages);
    const start = page * perPage;
    const end = Math.min(reachable, start + perPage);
    list.replaceChildren(...sorted.slice(start, end).map(correspondenceCard));
    position.textContent = rangeLabel(page, perPage, reachable);
    controls.hidden = pages < 2;
  }
  prev.addEventListener('click', () => show(page - 1));
  next.addEventListener('click', () => show(page + 1));

  // Card sizes live in the CSS (--corr-min-card, gap); this only counts how many fit.
  const resize = new ResizeObserver(([entry]) => {
    const style = getComputedStyle(list);
    const fit = cardsThatFit(
      entry.contentRect.width,
      parseFloat(style.getPropertyValue('--corr-min-card')),
      parseFloat(style.columnGap),
      CORRESPONDENCE_PER_PAGE,
    );
    if (fit !== perPage) {
      // Stay on the page that holds the first card shown, so a resize does not jump back.
      const first = page * perPage;
      perPage = fit;
      list.style.setProperty('--corr-columns', String(perPage));
      show(Math.floor(first / perPage));
    }
  });
  if (sorted.length) {
    resize.observe(list);
  }
  show(0);

  const section = el('section', { 'aria-labelledby': 'corr-title' }, [
    el('div', { class: 'section-head' }, [
      el('h2', { id: 'corr-title' }, ['Correspondence']),
      el('span', { class: 'muted' }, [
        `${sorted.length} ${sorted.length === 1 ? 'game' : 'games'} · your move first`,
      ]),
    ]),
    sorted.length ? list : el('p', { class: 'muted' }, ['No correspondence games yet.']),
    controls,
  ]);
  return { section, stop: () => resize.disconnect() };
}

/**
 * Draws the My games screen into `root` and keeps the live clocks ticking.
 * @param {HTMLElement} root
 * @param {{
 *   live: import('./myGamesModel.js').LiveGame[],
 *   correspondence: import('./myGamesModel.js').CorrespondenceGame[],
 *   maxCorrespondencePages?: number,
 *   onChallenge?: () => void,
 *   clock?: (id: string) => import('../../atproto/clock.js').ClockState | null,
 * }} data `onChallenge` runs when the player presses Challenge a player.
 * @returns {() => void} Stops the clock timer and the resize watcher.
 */
export function mountMyGames(root, data) {
  // Copies, because the clock timer counts these down.
  const live = data.live.map((game) => ({ ...game }));
  // Read the store's clocks instead of subtracting timer intervals (which drift in background tabs).
  function updateClocks() {
    if (!data.clock) {
      return;
    }
    for (const game of live) {
      const times = data.clock(game.id);
      game.yourClockMs = times?.[game.yourColor] ?? null;
      game.theirClockMs = times?.[game.yourColor === 'white' ? 'black' : 'white'] ?? null;
      game.running = times?.running ?? null;
    }
  }
  updateClocks();
  const liveView = liveSection(live, data.onChallenge);
  const corrView = correspondenceSection(
    data.correspondence,
    data.maxCorrespondencePages ?? DEFAULT_MAX_CORRESPONDENCE_PAGES,
  );
  root.replaceChildren(liveView.section, corrView.section);

  // Run down the clock of whoever is to move in every live game.
  const timer = window.setInterval(() => {
    if (data.clock) {
      updateClocks();
      liveView.redrawClocks();
      return;
    }
    for (const game of live) {
      if (game.phaseLabel || game.yourClockMs === null || game.theirClockMs === null) {
        continue;
      }
      if (game.yourTurn) {
        game.yourClockMs = Math.max(0, game.yourClockMs - TICK_MS);
      } else {
        game.theirClockMs = Math.max(0, game.theirClockMs - TICK_MS);
      }
    }
    liveView.redrawClocks();
  }, TICK_MS);
  return () => {
    window.clearInterval(timer);
    corrView.stop();
  };
}
