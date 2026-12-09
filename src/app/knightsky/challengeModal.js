// @ts-check
// DOM for the Challenge a player modal (design/claude-design-artifacts/ChallengeModal.dc.html).
// The logic lives in challengeModel.js; the account side comes in as ChallengeServices, so this
// file only draws the form and reports what happened.
import { TIME_CONTROLS } from '../game/timeControl.js';
import { avatarColor } from './avatar.js';
import {
  challengeTerms,
  defaultForm,
  firstName,
  normalizeHandle,
  opponentOptions,
  paceLabel,
  updateForm,
} from './challengeModel.js';
import { el } from './dom.js';

/**
 * @typedef {import('./challengeModel.js').Player} Player
 * @typedef {import('./challengeModel.js').ChallengeForm} ChallengeForm
 * @typedef {import('./challengeModel.js').PlayerColor} PlayerColor
 * @typedef {import('./challengeModel.js').Clock} Clock
 * @typedef {{
 *   signedIn: boolean,
 *   loginHref: string,
 *   recentOpponents: () => Promise<Player[]>,
 *   findPlayer: (handle: string) => Promise<Player | null>,
 *   sendInvite: (did: string, color: PlayerColor, clock?: Clock) =>
 *     Promise<{ ok: true, gameId: string, link: string } | { ok: false, error: string }>,
 * }} ChallengeServices What the modal needs from the signed-in account. `findPlayer` resolves
 *   null for a handle it can't find.
 * @typedef {{ did: string | null, handle: string, name: string }} Choice
 *   An opponent to send to. `did` is null for a typed handle not looked up yet.
 */

const CLOSE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"></path><path d="M18 6L6 18"></path></svg>';
const SEARCH_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>';
const CHECK_ICON =
  '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"></path></svg>';

/**
 * An element whose content is a fixed SVG from this file, never player text.
 * @param {string} tag
 * @param {Record<string, string>} attrs
 * @param {string} svg
 */
function withIcon(tag, attrs, svg) {
  const node = el(tag, attrs);
  node.innerHTML = svg;
  return node;
}

/**
 * One segmented radio button: a visually hidden radio inside its label, so arrow keys, the
 * checked state and screen readers all work as for any radio group.
 * @param {string} name
 * @param {string} value
 * @param {boolean} checked
 * @param {string} label
 * @param {string} [sub] a smaller second line
 */
function segment(name, value, checked, label, sub) {
  const input = el('input', { type: 'radio', name, value, class: 'visually-hidden', checked });
  const text = [el('span', { class: 'seg-label' }, [label])];
  if (sub) {
    text.push(el('span', { class: 'seg-sub' }, [sub]));
  }
  return el('label', { class: 'segment' }, [input, ...text]);
}

/**
 * @param {Choice} person
 * @param {boolean} checked
 * @param {string} detail second line, e.g. the handle
 */
function personOption(person, checked, detail) {
  const initial = el('span', { class: 'avatar', 'aria-hidden': 'true' }, [
    (person.name.replace(/^@/, '').charAt(0) || '?').toUpperCase(),
  ]);
  initial.style.background = avatarColor(person.handle);
  return el('label', { class: 'person' }, [
    el('input', {
      type: 'radio',
      name: 'opponent',
      value: person.handle,
      class: 'visually-hidden',
      checked,
    }),
    initial,
    el('span', { class: 'player-text' }, [
      el('strong', {}, [person.name]),
      el('span', {}, [detail]),
    ]),
    el('span', { class: 'person-dot', 'aria-hidden': 'true' }),
  ]);
}

/** The sign-in prompt shown instead of the form when nobody is signed in. @param {string} href */
function signInPanel(href) {
  return el('div', { class: 'challenge-body' }, [
    el('p', {}, ['Sign in with your handle to challenge a player.']),
    el('div', { class: 'actions' }, [el('a', { class: 'button primary', href }, ['Sign in'])]),
  ]);
}

/**
 * Opens the Challenge a player modal. It removes itself from the page when closed.
 *
 * @param {ChallengeServices} services
 * @returns {HTMLDialogElement}
 */
export function openChallengeModal(services) {
  const dialog = /** @type {HTMLDialogElement} */ (
    el('dialog', { class: 'challenge', 'aria-labelledby': 'challenge-title' })
  );
  const title = el('h2', { id: 'challenge-title' }, ['Challenge a player']);
  const close = withIcon(
    'button',
    { type: 'button', class: 'icon-button', 'aria-label': 'Close' },
    CLOSE_ICON,
  );
  close.addEventListener('click', () => dialog.close());
  dialog.append(el('div', { class: 'challenge-head' }, [title, close]));
  if (services.signedIn) {
    dialog.append(...challengeViews(services, dialog, title));
  } else {
    dialog.append(signInPanel(services.loginHref));
  }
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** The Opponent field: a search box and a radio list of people. */
function opponentSection() {
  const query = /** @type {HTMLInputElement} */ (
    el('input', {
      id: 'challenge-query',
      type: 'text',
      autocomplete: 'off',
      autocapitalize: 'none',
      spellcheck: 'false',
      placeholder: 'Type a handle, e.g. alice.bsky.social',
    })
  );
  // Enter in the search box would send at once; a challenge should only go out from the button.
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
    }
  });
  const listLabel = el('legend', { class: 'list-label' });
  const people = el('div', { class: 'people' });
  const note = el('p', { class: 'muted small' });
  const node = el('div', { class: 'field' }, [
    el('label', { for: 'challenge-query', class: 'field-label' }, ['Opponent']),
    el('div', { class: 'search' }, [
      withIcon('span', { class: 'search-icon' }, SEARCH_ICON),
      query,
    ]),
    el('fieldset', { class: 'people-group' }, [listLabel, people, note]),
  ]);
  return { node, query, listLabel, people, note };
}

/** The You play field. */
function colorSection() {
  return el('fieldset', { class: 'field' }, [
    el('legend', { class: 'field-label' }, ['You play']),
    el('div', { class: 'segments three' }, [
      segment('color', 'white', false, 'White'),
      segment('color', 'random', true, 'Random'),
      segment('color', 'black', false, 'Black'),
    ]),
  ]);
}

/** The same time controls as the bot page, including No clock. */
function paceSection() {
  const select = /** @type {HTMLSelectElement} */ (
    el(
      'select',
      { id: 'challenge-time', name: 'timeControl' },
      TIME_CONTROLS.map((control) => el('option', { value: control.id }, [control.label])),
    )
  );
  const node = el('div', { class: 'field' }, [
    el('label', { for: 'challenge-time', class: 'field-label' }, ['Time control']),
    select,
    el('p', { class: 'muted small' }, [
      '3+2 means 3 minutes per player, plus 2 seconds after each move. No clock has no time limit.',
    ]),
  ]);
  return { node, select };
}

/** The view after sending: what was sent, the invite link, and what to do next. */
function sentView() {
  const title = el('strong', { class: 'sent-title', tabindex: '-1' });
  const text = el('p');
  const linkInput = /** @type {HTMLInputElement} */ (
    el('input', { type: 'text', readonly: true, class: 'link-input', 'aria-label': 'Invite link' })
  );
  const linkHelp = el('p', { class: 'muted small' });
  const copy = el('button', { type: 'button', class: 'button' }, ['Copy link']);
  copy.addEventListener('click', () => copyLink(linkInput, copy));
  const again = el('button', { type: 'button', class: 'button' }, ['Challenge someone else']);
  const done = el('button', { type: 'button', class: 'button primary' }, ['Done']);
  const node = el('div', { class: 'challenge-sent' }, [
    withIcon('span', { class: 'sent-icon' }, CHECK_ICON),
    title,
    text,
    el('div', { class: 'share' }, [
      el('span', { class: 'field-label' }, ['Invite link']),
      linkHelp,
      el('div', { class: 'share-row' }, [linkInput, copy]),
    ]),
    el('div', { class: 'actions' }, [again, done]),
  ]);
  node.hidden = true;
  return { node, title, text, linkInput, linkHelp, copy, again, done };
}

/** Every element the modal updates after it is built. */
function buildParts() {
  const opponent = opponentSection();
  const pace = paceSection();
  const error = el('p', { class: 'challenge-error', role: 'alert' });
  const cancel = el('button', { type: 'button', class: 'button' }, ['Cancel']);
  const send = /** @type {HTMLButtonElement} */ (
    el('button', { type: 'submit', class: 'button primary' })
  );
  const form = /** @type {HTMLFormElement} */ (
    el('form', { class: 'challenge-body', novalidate: true }, [
      opponent.node,
      colorSection(),
      pace.node,
      error,
      el('div', { class: 'actions' }, [cancel, send]),
    ])
  );
  return { form, opponent, pace, error, cancel, send, sent: sentView() };
}

/**
 * @typedef {ReturnType<typeof buildParts>} Parts
 * @typedef {{ form: ChallengeForm, recents: Player[], picked: string | null, loaded: boolean }} State
 *   `picked` is the checked opponent's handle; `loaded` is whether the recent opponents arrived.
 */

/**
 * Builds the form and the "Challenge sent" view (one shown at a time) and wires them up.
 *
 * @param {ChallengeServices} services
 * @param {HTMLDialogElement} dialog
 * @param {HTMLElement} title the modal's heading, which says when the challenge is sent
 * @returns {HTMLElement[]}
 */
function challengeViews(services, dialog, title) {
  /** @type {State} */
  const state = { form: defaultForm(), recents: [], picked: null, loaded: false };
  const parts = buildParts();
  parts.pace.select.value = state.form.timeControl;

  parts.form.addEventListener('input', (event) => {
    const target = /** @type {HTMLInputElement | HTMLSelectElement} */ (event.target);
    if (target.name === 'opponent') {
      state.picked = target.value;
    }
    state.form = updateForm(state.form, target.name, target.value);
    parts.error.textContent = '';
    draw(state, parts, target === parts.opponent.query);
  });
  parts.form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit(state, parts, services).then((sent) => {
      if (sent) {
        title.textContent = 'Challenge sent';
      }
    });
  });
  parts.cancel.addEventListener('click', () => dialog.close());
  parts.sent.done.addEventListener('click', () => dialog.close());
  parts.sent.again.addEventListener('click', () => {
    title.textContent = 'Challenge a player';
    state.picked = null;
    parts.opponent.query.value = '';
    parts.sent.node.hidden = true;
    parts.form.hidden = false;
    draw(state, parts, true);
    parts.opponent.query.focus();
  });

  services
    .recentOpponents()
    .catch(() => [])
    .then((players) => {
      state.recents = players;
      state.loaded = true;
      draw(state, parts, true);
    });
  draw(state, parts, true);
  return [parts.form, parts.sent.node];
}

/**
 * The opponent the form would send to: the checked one, or else the typed handle.
 * @param {State} state
 * @param {Parts} parts
 * @returns {Choice | null}
 */
function chosen(state, parts) {
  const options = opponentOptions(state.recents, parts.opponent.query.value);
  const typed = normalizeHandle(parts.opponent.query.value);
  // With nothing checked, a typed handle is the choice, so Send works without clicking it.
  return (
    options.find((p) => p.handle === state.picked) ??
    options.find((p) => p.handle === typed) ??
    null
  );
}

/**
 * Redraws what depends on the state. The people list is only redrawn when asked, so typing in
 * the time control doesn't rebuild it.
 *
 * @param {State} state
 * @param {Parts} parts
 * @param {boolean} people
 */
function draw(state, parts, people) {
  if (people) {
    drawPeople(state, parts);
  }
  const opponent = chosen(state, parts);
  parts.send.textContent = opponent
    ? `Send challenge to ${firstName(opponent.name)}`
    : 'Pick an opponent';
}

/** @param {State} state @param {Parts} parts */
function drawPeople(state, parts) {
  const { query, listLabel, people, note } = parts.opponent;
  const options = opponentOptions(state.recents, query.value);
  if (!options.some((p) => p.handle === state.picked)) {
    state.picked = null;
  }
  listLabel.textContent = query.value.trim() ? 'Matches' : 'Recent opponents';
  people.replaceChildren(
    ...options.map((p) =>
      personOption(p, p.handle === state.picked, p.did ? `@${p.handle}` : 'New opponent'),
    ),
  );
  if (!state.loaded) {
    note.textContent = 'Loading recent opponents…';
  } else {
    note.textContent = options.length ? '' : 'No recent opponents yet. Type a handle above.';
  }
}

/**
 * Sends the challenge and shows the result. Resolves true once it is sent.
 *
 * @param {State} state
 * @param {Parts} parts
 * @param {ChallengeServices} services
 */
async function submit(state, parts, services) {
  const opponent = chosen(state, parts);
  if (!opponent) {
    parts.error.textContent = 'Pick an opponent or type their handle.';
    parts.opponent.query.focus();
    return false;
  }
  if (parts.send.disabled) {
    return false;
  }
  const label = paceLabel(state.form);
  const terms = challengeTerms(state.form);
  if (!terms.ok) {
    parts.error.textContent = terms.error;
    return false;
  }
  parts.send.disabled = true;
  parts.send.textContent = 'Sending…';
  const outcome = await sendTo(services, opponent, terms);
  parts.send.disabled = false;
  if (!outcome.ok) {
    parts.error.textContent = outcome.error;
    draw(state, parts, false);
    return false;
  }
  const { sent } = parts;
  const { player } = outcome;
  sent.title.textContent = `Challenge sent to ${player.name}`;
  sent.text.textContent = `You play ${terms.color === 'white' ? 'White' : 'Black'} · ${label}. The game shows up in your list as soon as they accept.`;
  sent.linkHelp.textContent = `Send this link to @${player.handle}. Only they can accept with it.`;
  sent.linkInput.value = outcome.link;
  sent.copy.textContent = 'Copy link';
  parts.form.hidden = true;
  sent.node.hidden = false;
  sent.title.focus();
  return true;
}

/**
 * Looks up a typed handle if needed, then sends the invite.
 *
 * @param {ChallengeServices} services
 * @param {Choice} opponent
 * @param {{ color: PlayerColor, clock?: Clock }} terms
 * @returns {Promise<{ ok: true, player: Player, link: string } | { ok: false, error: string }>}
 */
async function sendTo(services, opponent, { color, clock }) {
  const player = opponent.did
    ? { ...opponent, did: opponent.did }
    : await services.findPlayer(opponent.handle).catch(() => null);
  if (!player) {
    return {
      ok: false,
      error: `Couldn't find @${opponent.handle}. Check the handle and try again.`,
    };
  }
  const result = await services.sendInvite(player.did, color, clock);
  return result.ok ? { ok: true, player, link: result.link } : { ok: false, error: result.error };
}

/**
 * Copies the invite link; if the browser refuses, selects it so the player can copy it.
 * @param {HTMLInputElement} input
 * @param {HTMLElement} button
 */
async function copyLink(input, button) {
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = 'Copied';
  } catch {
    input.select();
    button.textContent = 'Press Ctrl+C to copy';
  }
}
