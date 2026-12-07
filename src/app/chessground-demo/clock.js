// @ts-check
/** @typedef {'white' | 'black'} ColorName */

const MS_PER_SECOND = 1000;
/** @type {ColorName[]} */
export const COLORS = ['white', 'black'];

/**
 * Creates a chess clock. Time is worked out from timestamps given by `now`,
 * so it stays correct even if nobody asks for it for a while.
 *
 * @param {Object} options
 * @param {number} options.initialSeconds - Time each side starts with. Infinity for no clock.
 * @param {number} [options.incrementSeconds] - Added to a side's time after each of its moves.
 * @param {() => number} options.now - Returns the current time in milliseconds.
 */
export function createClock({ initialSeconds, incrementSeconds = 0, now }) {
  let initialMs = initialSeconds * MS_PER_SECOND;
  let incrementMs = incrementSeconds * MS_PER_SECOND;
  const fullTime = () => ({ white: initialMs, black: initialMs });
  let left = fullTime();
  /** @type {ColorName | null} */
  let running = null;
  /**
   * Whose move the clock is on, even before it first runs, so White's first move earns the
   * increment too. Null right after restore(), so the next start() adds none.
   *
   * @type {ColorName | null}
   */
  let toMove = 'white';
  let startedAt = 0;

  /** Charges the time since the last start to the running side. */
  function charge() {
    if (running) {
      left[running] -= now() - startedAt;
    }
  }

  /**
   * @param {ColorName} color
   * @returns {number} Milliseconds left, never below 0.
   */
  function remaining(color) {
    const elapsed = running === color ? now() - startedAt : 0;
    return Math.max(0, left[color] - elapsed);
  }

  return {
    /**
     * Charges the running side, then counts down for `color`. When the turn passes to the
     * other side, the side that just moved gets the increment.
     *
     * @param {ColorName} color
     */
    start(color) {
      charge();
      if (toMove && toMove !== color) {
        left[toMove] += incrementMs;
      }
      running = color;
      toMove = color;
      startedAt = now();
    },

    /** Freezes both sides. */
    stop() {
      charge();
      running = null;
    },

    /**
     * Both sides' remaining time right now, to put back later with restore() (#138 undo).
     *
     * @returns {Record<ColorName, number>}
     */
    snapshot() {
      return { white: remaining('white'), black: remaining('black') };
    },

    /**
     * Puts back times from snapshot() and stops the clock; start() then runs it again without
     * adding an increment.
     *
     * @param {Record<ColorName, number>} times
     */
    restore(times) {
      left = { ...times };
      running = null;
      toMove = null;
    },

    /**
     * Gives both sides full time and stops the clock, optionally with a new time control.
     *
     * @param {{ initialSeconds: number, incrementSeconds: number }} [timeControl]
     */
    reset(timeControl) {
      if (timeControl) {
        initialMs = timeControl.initialSeconds * MS_PER_SECOND;
        incrementMs = timeControl.incrementSeconds * MS_PER_SECOND;
      }
      left = fullTime();
      running = null;
      toMove = 'white';
    },

    remaining,

    /**
     * @returns {ColorName | null} The side that ran out of time.
     */
    flagged() {
      return COLORS.find((color) => remaining(color) === 0) ?? null;
    },
  };
}

/** Under this much time left, a side hears the low-time beep (#149). */
const LOW_TIME_MS = 10000;

/**
 * Which sides should hear the low-time beep now (#149): each watched side under 10 s that has not
 * flagged and was not warned yet. A side back at 10 s or more (after an undo) is warned again the
 * next time it drops under.
 *
 * @param {(color: ColorName) => number} remaining - Milliseconds left, e.g. clock.remaining.
 * @param {Set<ColorName>} warned - Sides already warned; updated in place.
 * @param {ColorName[]} watched - Only the player against the bot; both sides in Player vs Player.
 * @returns {ColorName[]} The sides to beep for.
 */
export function lowTimeBeeps(remaining, warned, watched) {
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
}
