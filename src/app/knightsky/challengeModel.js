// @ts-check
// Logic for the Challenge a player modal: time controls, the terms an invite is sent with, and
// the labels. No DOM here, so it can be unit tested; challengeModal.js draws it.

import { TIME_CONTROLS, timeControl } from '../chessground-demo/timeControl.js';

/**
 * @typedef {'white' | 'black'} PlayerColor
 * @typedef {PlayerColor | 'random'} ColorChoice
 * @typedef {{ color: ColorChoice, timeControl: string }} ChallengeForm
 * @typedef {{ did: string, handle: string, name: string }} Player
 * @typedef {{ initialMs: number, incrementMs: number }} Clock
 */

/** How many recent opponents the modal lists. */
export const MAX_RECENT = 5;

/** @returns {ChallengeForm} The form as it opens: Random and the bot page's default time. */
export function defaultForm() {
  return { color: 'random', timeControl: timeControl(undefined).id };
}

/**
 * The invite's color and clock. Random is decided once; No clock omits the clock entirely.
 * @param {ChallengeForm} form
 * @param {() => number} [random] replaceable for tests
 * @returns {{ ok: true, color: PlayerColor, clock?: Clock } | { ok: false, error: string }}
 */
export function challengeTerms(form, random = Math.random) {
  const control = TIME_CONTROLS.find((choice) => choice.id === form.timeControl);
  if (!control) {
    return { ok: false, error: 'Choose a time control.' };
  }
  const color = form.color === 'random' ? (random() < 0.5 ? 'white' : 'black') : form.color;
  if (control.id === 'none') {
    return { ok: true, color };
  }
  return {
    ok: true,
    color,
    clock: {
      initialMs: control.initialSeconds * 1000,
      incrementMs: control.incrementSeconds * 1000,
    },
  };
}

/** The selected time control's shared label. @param {ChallengeForm} form */
export function paceLabel(form) {
  return timeControl(form.timeControl).label;
}

/**
 * A typed handle as the lookup wants it: trimmed, lower case, without a leading at sign.
 * @param {string} text
 */
export function normalizeHandle(text) {
  return text.trim().replace(/^@/, '').toLowerCase();
}

/**
 * The recent opponents that match what the player typed, by name or handle.
 * @param {Player[]} players
 * @param {string} query
 */
export function matchingPlayers(players, query) {
  const wanted = normalizeHandle(query);
  return wanted
    ? players.filter((p) => `${p.name} ${p.handle}`.toLowerCase().includes(wanted))
    : players;
}

/**
 * The opponent DIDs of my games, latest first, without repeats or my own DID. `games` is in the
 * order the store lists them: the order it first saw each game, so the end is the newest.
 *
 * @param {{ opponentDid: string }[]} games
 * @param {string} myDid
 * @param {number} [limit]
 */
export function recentOpponentDids(games, myDid, limit = MAX_RECENT) {
  const dids = [...new Set(games.map((g) => g.opponentDid).reverse())];
  return dids.filter((did) => did !== myDid).slice(0, limit);
}

/**
 * The first word of a name, for "Send challenge to Ana".
 * @param {string} name
 */
export function firstName(name) {
  return name.trim().split(/\s+/)[0] || name;
}

/**
 * Updates a form field; inputs outside the form's model leave it as it is.
 * @param {ChallengeForm} form
 * @param {string} name
 * @param {string} value
 * @returns {ChallengeForm}
 */
export function updateForm(form, name, value) {
  if (name === 'timeControl') {
    return { ...form, timeControl: value };
  }
  if (name === 'color' && ['white', 'black', 'random'].includes(value)) {
    return { ...form, color: /** @type {ColorChoice} */ (value) };
  }
  return form;
}

/**
 * The opponents to list: recent ones matching what was typed, plus the typed handle itself as a
 * new opponent (with no DID yet) unless a recent one already has it.
 *
 * @param {Player[]} recents
 * @param {string} query
 * @returns {{ did: string | null, handle: string, name: string }[]}
 */
export function opponentOptions(recents, query) {
  const typed = normalizeHandle(query);
  const matches = matchingPlayers(recents, query);
  if (!typed || matches.some((p) => p.handle === typed)) {
    return matches;
  }
  return [...matches, { did: null, handle: typed, name: `@${typed}` }];
}
