// @ts-check
/**
 * clock.js — online game clocks (#64, ADR 0016). Each game record's `clock` holds only its
 * owner's latest move: `remainingMs` and `movedAt` (ADR 0001). The player to move's time runs
 * from the opponent's `movedAt`, and White's clock starts with White's first move. There is no
 * server to keep time, so times are claims from each player's device, checked with a tolerance.
 * The functions are pure: the caller passes `now` (e.g. `Date.now()`).
 */

/** Slack for differences between the players' device clocks and for network delay. */
export const CLOCK_TOLERANCE_MS = 2000;

/**
 * @typedef {import('./records.js').Clock} Clock
 * @typedef {import('./records.js').PlayerColor} PlayerColor
 * @typedef {{ color: PlayerColor, fen: string, clock?: Clock }} GameValue the parts of a game
 *   record's value the clock needs
 * @typedef {{ white: number, black: number, running: PlayerColor | null, flagged: PlayerColor | null }} ClockState
 *   `white` and `black` are milliseconds left (never below 0), `running` is whose clock is
 *   ticking, and `flagged` is who has run out of time, tolerance included.
 */

/**
 * Both sides' time at `now`. Uses only the clocks and positions, not `status`, so it can check
 * a timeout claim in an ended record; the caller stops showing the clock once the game is over.
 *
 * @param {GameValue} myValue my game record's value
 * @param {GameValue | null} theirValue the opponent's, or null before they accept
 * @param {number} now milliseconds since the epoch
 * @returns {ClockState | null} null for an untimed game
 */
export function clockState(myValue, theirValue, now) {
  const mine = myValue.clock;
  if (!mine || (theirValue && !theirValue.clock)) {
    return null;
  }
  // Before they accept, their side has the full time and no move.
  const theirs = theirValue?.clock ?? { ...mine, remainingMs: mine.initialMs, movedAt: undefined };
  const clocks =
    myValue.color === 'white' ? { white: mine, black: theirs } : { white: theirs, black: mine };
  const toMove = sideToMove(myValue, theirValue);
  const lastMovedAt = clocks[toMove === 'white' ? 'black' : 'white'].movedAt;
  // Nobody has moved yet, so White's clock has not started.
  const running = lastMovedAt === undefined ? null : toMove;
  const elapsed = running ? now - Date.parse(/** @type {string} */ (lastMovedAt)) : 0;
  const left = clocks[toMove].remainingMs;
  return {
    white: clocks.white.remainingMs,
    black: clocks.black.remainingMs,
    [toMove]: Math.max(0, left - elapsed),
    running,
    flagged: running && elapsed >= left + CLOCK_TOLERANCE_MS ? running : null,
  };
}

/**
 * The clock to write with my move: my time left now plus the increment, stamped with `now`.
 * Pass it as `clock` to postMove().
 *
 * @param {GameValue} myValue
 * @param {GameValue | null} theirValue
 * @param {number} now
 * @returns {Clock | undefined} undefined for an untimed game
 */
export function nextClock(myValue, theirValue, now) {
  const state = clockState(myValue, theirValue, now);
  if (!state || !myValue.clock) {
    return undefined;
  }
  const { initialMs, incrementMs } = myValue.clock;
  return {
    initialMs,
    incrementMs,
    remainingMs: state[myValue.color] + incrementMs,
    movedAt: new Date(now).toISOString(),
  };
}

/**
 * The clock my record had before its latest move, worked back from that move's clock: the
 * reverse of nextClock(). For a move the opponent rejected, whose clock no longer counts; my clock
 * then runs again from their last move. `movedAt` is left out: the time of my move before that is
 * not in the record, and nothing needs it while I am to move. If the move was made in the
 * tolerance after my time ran out, nextClock() wrote 0 and this gives back up to the tolerance.
 *
 * @param {GameValue} myValue my record, with the move
 * @param {GameValue | null} theirValue their record the move answered
 * @returns {Clock | undefined} undefined for an untimed game
 */
export function clockBeforeMove(myValue, theirValue) {
  const clock = myValue.clock;
  if (!clock) {
    return undefined;
  }
  const { initialMs, incrementMs, remainingMs, movedAt } = clock;
  const theirMovedAt = theirValue?.clock?.movedAt;
  // My clock ran from their last move; before they moved at all (my first move as White), not.
  // Not clamped at 0: if my device's clock was behind theirs, nextClock() added that time to my
  // clock, and the negative time used takes it off again.
  const used =
    movedAt === undefined || theirMovedAt === undefined
      ? 0
      : Date.parse(movedAt) - Date.parse(theirMovedAt);
  return { initialMs, incrementMs, remainingMs: Math.max(0, remainingMs - incrementMs + used) };
}

/**
 * Why the clock in the opponent's new move does not add up, or null if it does. Their
 * `remainingMs` must match their time at their `movedAt`, worked out from their previous record,
 * plus the increment. My record decides whether the game is timed: in a timed game every record
 * of theirs must carry a clock, and in an untimed one none may. A non-null result is a reason to
 * reject with `badClock`.
 *
 * @param {GameValue} before their record as last accepted
 * @param {GameValue} after their record with the new move
 * @param {GameValue} myValue my record, with the move they answered
 * @param {number} now when I received their move
 * @returns {string | null}
 */
export function clockError(before, after, myValue, now) {
  if (!myValue.clock) {
    return after.clock ? 'A clock was added to an untimed game' : null;
  }
  const clock = after.clock;
  if (!before.clock || !clock) {
    return 'A timed game needs a clock in every record';
  }
  if (
    clock.initialMs !== myValue.clock.initialMs ||
    clock.incrementMs !== myValue.clock.incrementMs
  ) {
    return 'The time control changed';
  }
  if (!Number.isSafeInteger(clock.remainingMs) || clock.remainingMs < 0) {
    return 'remainingMs is not a whole number of milliseconds';
  }
  const movedAt = typeof clock.movedAt === 'string' ? Date.parse(clock.movedAt) : NaN;
  if (!Number.isFinite(movedAt)) {
    return 'movedAt is not a valid time';
  }
  const myMovedAt =
    myValue.clock.movedAt === undefined ? -Infinity : Date.parse(myValue.clock.movedAt);
  if (movedAt > now + CLOCK_TOLERANCE_MS || movedAt < myMovedAt - CLOCK_TOLERANCE_MS) {
    return 'movedAt is not between my move and now';
  }
  const state = /** @type {ClockState} */ (clockState(myValue, before, movedAt));
  if (state.flagged === after.color) {
    return 'Moved after running out of time';
  }
  const expected = state[after.color] + clock.incrementMs;
  return Math.abs(clock.remainingMs - expected) > CLOCK_TOLERANCE_MS
    ? `remainingMs is ${clock.remainingMs}, expected about ${expected}`
    : null;
}

/**
 * Whose turn it is, from the FEN of whichever record has more moves.
 *
 * @param {GameValue} myValue
 * @param {GameValue | null} theirValue
 * @returns {PlayerColor}
 */
function sideToMove(myValue, theirValue) {
  const latest = theirValue && plies(theirValue.fen) > plies(myValue.fen) ? theirValue : myValue;
  return latest.fen.split(' ')[1] === 'w' ? 'white' : 'black';
}

/**
 * Half-moves played, from a FEN's side to move and fullmove number.
 *
 * @param {string} fen
 */
function plies(fen) {
  const [, side, , , , fullmove] = fen.split(' ');
  return (Number(fullmove) - 1) * 2 + (side === 'b' ? 1 : 0);
}
