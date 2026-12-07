// @ts-check
/**
 * timeControl.js — the time control choices on the bot page (QoL 13 of #95), written like
 * lichess: "3+2" is 3 minutes each plus 2 seconds after every move.
 */

/** @typedef {{ id: string, label: string, initialSeconds: number, incrementSeconds: number }} TimeControl */

/** @type {readonly TimeControl[]} */
export const TIME_CONTROLS = Object.freeze([
  { id: '1+0', label: '1+0 Bullet', initialSeconds: 60, incrementSeconds: 0 },
  { id: '3+0', label: '3+0 Blitz', initialSeconds: 180, incrementSeconds: 0 },
  { id: '3+2', label: '3+2 Blitz', initialSeconds: 180, incrementSeconds: 2 },
  { id: '5+0', label: '5+0 Blitz', initialSeconds: 300, incrementSeconds: 0 },
  { id: '10+0', label: '10+0 Rapid', initialSeconds: 600, incrementSeconds: 0 },
  { id: '15+10', label: '15+10 Rapid', initialSeconds: 900, incrementSeconds: 10 },
  { id: 'none', label: 'No clock', initialSeconds: Infinity, incrementSeconds: 0 },
]);

export const DEFAULT_TIME_CONTROL = '10+0';
const STORAGE_KEY = 'knightsky.timeControl';

/**
 * @param {string | null | undefined} id
 * @returns {TimeControl} The matching choice, or the default for an unknown id.
 */
export function timeControl(id) {
  return (
    TIME_CONTROLS.find((choice) => choice.id === id) ??
    /** @type {TimeControl} */ (TIME_CONTROLS.find((choice) => choice.id === DEFAULT_TIME_CONTROL))
  );
}

/**
 * @param {Pick<Storage, 'getItem'> | undefined} storage
 * @returns {TimeControl} The choice made earlier this session, or the default.
 */
export function loadTimeControl(storage) {
  try {
    return timeControl(storage?.getItem(STORAGE_KEY));
  } catch {
    return timeControl(DEFAULT_TIME_CONTROL);
  }
}

/**
 * @param {Pick<Storage, 'setItem'> | undefined} storage
 * @param {string} id
 */
export function saveTimeControl(storage, id) {
  try {
    storage?.setItem(STORAGE_KEY, id);
  } catch {
    // Not remembering is fine.
  }
}
