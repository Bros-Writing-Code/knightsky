// @ts-check
// Logic for the Challenge a player modal: time controls, the terms an invite is sent with, and
// the labels. No DOM here, so it can be unit tested; challengeModal.js draws it.

/**
 * @typedef {'white' | 'black'} PlayerColor
 * @typedef {PlayerColor | 'random'} ColorChoice
 * @typedef {'live' | 'correspondence'} Pace
 * @typedef {'bullet' | 'blitz' | 'rapid' | 'custom'} PresetId
 * @typedef {{ id: PresetId, name: string, minutes: number | null, increment: number }} Preset
 *   `minutes` is null for Custom, where the player types it.
 * @typedef {{
 *   color: ColorChoice,
 *   pace: Pace,
 *   preset: PresetId,
 *   customMinutes: string,
 *   increment: string | null,
 * }} ChallengeForm What the form holds. Number fields are the raw input text; `increment` is null
 *   until the player changes it, so it follows the preset's default.
 * @typedef {{ did: string, handle: string, name: string }} Player
 * @typedef {{ initialMs: number, incrementMs: number }} Clock
 */

/** Live presets from the design. Increments are the design's proposed defaults. */
export const PRESETS = /** @type {const} */ ([
  { id: 'bullet', name: 'Bullet', minutes: 1, increment: 1 },
  { id: 'blitz', name: 'Blitz', minutes: 5, increment: 3 },
  { id: 'rapid', name: 'Rapid', minutes: 10, increment: 5 },
  { id: 'custom', name: 'Custom', minutes: null, increment: 0 },
]);

export const MAX_MINUTES = 180;
export const MAX_INCREMENT = 60;
/** How many recent opponents the modal lists. */
export const MAX_RECENT = 5;

/** @returns {ChallengeForm} The form as it opens: Random, Live, Blitz. */
export function defaultForm() {
  return { color: 'random', pace: 'live', preset: 'blitz', customMinutes: '15', increment: null };
}

/** @param {PresetId} id */
function presetById(id) {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[1];
}

/**
 * The live time control the form describes, or why it is invalid.
 *
 * @param {ChallengeForm} form
 * @returns {{ ok: true, minutes: number, increment: number } | { ok: false, error: string }}
 */
export function liveControl(form) {
  const preset = presetById(form.preset);
  const minutes = preset.minutes ?? Number(form.customMinutes);
  const increment = form.increment === null ? preset.increment : Number(form.increment);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) {
    return { ok: false, error: `Minutes must be a whole number from 1 to ${MAX_MINUTES}.` };
  }
  // The empty string would pass as 0 below, so it is checked first.
  const badIncrement = !Number.isInteger(increment) || increment < 0 || increment > MAX_INCREMENT;
  if (form.increment === '' || badIncrement) {
    return { ok: false, error: `Increment must be a whole number from 0 to ${MAX_INCREMENT}.` };
  }
  return { ok: true, minutes, increment };
}

/**
 * The color and clock to send the invite with. Random is decided here, once, so the confirmation
 * can say which color the player got. Correspondence games have no clock.
 *
 * @param {ChallengeForm} form
 * @param {() => number} [random] replaceable for tests
 * @returns {{ ok: true, color: PlayerColor, clock?: Clock } | { ok: false, error: string }}
 */
export function challengeTerms(form, random = Math.random) {
  const color = form.color === 'random' ? (random() < 0.5 ? 'white' : 'black') : form.color;
  if (form.pace === 'correspondence') {
    return { ok: true, color };
  }
  const control = liveControl(form);
  if (!control.ok) {
    return control;
  }
  const clock = { initialMs: control.minutes * 60_000, incrementMs: control.increment * 1000 };
  return { ok: true, color, clock };
}

/**
 * e.g. "+3 sec added after each move" or "No increment".
 * @param {number} increment seconds
 */
export function incrementSummary(increment) {
  return increment ? `+${increment} sec added after each move` : 'No increment';
}

/**
 * The time control in words, e.g. "Blitz · 5 min + 3 sec", "15 min" or "No time limit".
 * @param {ChallengeForm} form
 */
export function paceLabel(form) {
  if (form.pace === 'correspondence') {
    return 'No time limit';
  }
  const control = liveControl(form);
  if (!control.ok) {
    return 'Live';
  }
  const time = `${control.minutes} min${control.increment ? ` + ${control.increment} sec` : ''}`;
  return form.preset === 'custom' ? time : `${presetById(form.preset).name} · ${time}`;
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
 * The form after one input changed. Picking a preset resets the increment to that preset's
 * default; names the form doesn't hold leave it as it is.
 *
 * @param {ChallengeForm} form
 * @param {string} name the input's name
 * @param {string} value
 * @returns {ChallengeForm}
 */
export function updateForm(form, name, value) {
  if (name === 'preset') {
    return { ...form, preset: /** @type {PresetId} */ (value), increment: null };
  }
  if (['color', 'pace', 'customMinutes', 'increment'].includes(name)) {
    return /** @type {ChallengeForm} */ ({ ...form, [name]: value });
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
