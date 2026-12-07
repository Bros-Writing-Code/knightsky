// @ts-check
/**
 * lowTime.js — the low-time beep (#149): each watched side hears it once when its clock drops
 * under 10 s. It keeps which sides were warned, so main.js doesn't have to (#194).
 */

/** @typedef {import('./clock.js').ColorName} ColorName */

/** Under this much time left, a side hears the low-time beep. */
export const LOW_TIME_MS = 10000;

/** Creates the warnings for one game; reset() when a new game starts. */
export function createLowTimeWarner() {
  /** @type {Set<ColorName>} Sides already warned. */
  const warned = new Set();

  return {
    /**
     * Which sides should hear the beep now: each watched side under 10 s that has not flagged
     * and was not warned yet. A side back at 10 s or more (after an undo) is warned again the
     * next time it drops under.
     *
     * @param {(color: ColorName) => number} remaining - Milliseconds left, e.g. clock.remaining.
     * @param {readonly ColorName[]} watched - Only the player against the bot; both in Player vs Player.
     * @returns {ColorName[]} The sides to beep for.
     */
    check(remaining, watched) {
      /** @type {ColorName[]} */
      const beeps = [];
      for (const color of watched) {
        const left = remaining(color);
        if (left >= LOW_TIME_MS) {
          warned.delete(color);
        } else if (left > 0 && !warned.has(color)) {
          warned.add(color);
          beeps.push(color);
        }
      }
      return beeps;
    },

    /** Forgets the warnings, for a new game. */
    reset() {
      warned.clear();
    },
  };
}
