import { describe, expect, it } from 'vitest';
import { CLOCK_TOLERANCE_MS, clockError, clockState, nextClock } from '../clock.js';
import { AFTER_E4, START_FEN } from './fakes.js';

const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const INITIAL = 60_000;
const INCREMENT = 1_000;
const T0 = Date.parse('2026-12-05T10:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();

/** A game record value; `clock` overrides the full-time clock, or `null` makes it untimed. */
function value(color, fen, clock = {}) {
  return {
    color,
    fen,
    ...(clock && {
      clock: { initialMs: INITIAL, incrementMs: INCREMENT, remainingMs: INITIAL, ...clock },
    }),
  };
}

// Alice is White and Bob is Black. White moved e4 at T0 with 60 + 1 seconds on her clock.
const aliceAfterE4 = value('white', AFTER_E4, { remainingMs: INITIAL + INCREMENT, movedAt: at(0) });
const bobAtStart = value('black', START_FEN);

describe('clockState', () => {
  it('is null for an untimed game', () => {
    expect(
      clockState(value('white', START_FEN, null), value('black', START_FEN, null), T0),
    ).toBeNull();
    expect(clockState(value('white', START_FEN), value('black', START_FEN, null), T0)).toBeNull();
  });

  it("does not start White's clock before the first move", () => {
    const state = { white: INITIAL, black: INITIAL, running: null, flagged: null };
    expect(clockState(value('white', START_FEN), bobAtStart, T0 + 99_000)).toEqual(state);
    expect(clockState(value('white', START_FEN), null, T0 + 99_000)).toEqual(state); // not accepted
  });

  it("runs Black's clock from White's movedAt, from the record with more moves", () => {
    const state = {
      white: INITIAL + INCREMENT,
      black: INITIAL - 5_000,
      running: 'black',
      flagged: null,
    };
    expect(clockState(aliceAfterE4, bobAtStart, T0 + 5_000)).toEqual(state);
    expect(clockState(bobAtStart, aliceAfterE4, T0 + 5_000)).toEqual(state);
  });

  it('flags only once the time is over by the tolerance, and never shows less than 0', () => {
    const justInside = clockState(bobAtStart, aliceAfterE4, T0 + INITIAL + CLOCK_TOLERANCE_MS - 1);
    expect(justInside).toMatchObject({ black: 0, running: 'black', flagged: null });
    const over = clockState(bobAtStart, aliceAfterE4, T0 + INITIAL + CLOCK_TOLERANCE_MS);
    expect(over).toMatchObject({ black: 0, flagged: 'black' });
  });

  it('ignores status, so a timeout claim in an ended record can be checked', () => {
    const claim = { ...aliceAfterE4, status: 'ended', termination: 'timeout', result: 'win' };
    expect(clockState(bobAtStart, claim, T0 + 70_000)?.flagged).toBe('black');
    expect(clockState(bobAtStart, claim, T0 + 10_000)?.flagged).toBeNull();
  });
});

describe('nextClock', () => {
  it('is undefined for an untimed game', () => {
    expect(nextClock(value('white', START_FEN, null), null, T0)).toBeUndefined();
  });

  it("gives White's first move the full time plus the increment", () => {
    expect(nextClock(value('white', START_FEN), bobAtStart, T0)).toEqual({
      initialMs: INITIAL,
      incrementMs: INCREMENT,
      remainingMs: INITIAL + INCREMENT,
      movedAt: at(0),
    });
  });

  it('charges the time since the opponent moved, then adds the increment', () => {
    expect(nextClock(bobAtStart, aliceAfterE4, T0 + 5_000)).toMatchObject({
      remainingMs: INITIAL - 5_000 + INCREMENT,
      movedAt: at(5_000),
    });
  });
});

describe('clockError', () => {
  // Bob answers e4 with e5 after 5 seconds; Alice checks it.
  const bobAfterE5 = (clock) => value('black', AFTER_E4_E5, clock);
  const honest = nextClock(bobAtStart, aliceAfterE4, T0 + 5_000);
  const check = (clock, now = T0 + 6_000) =>
    clockError(bobAtStart, bobAfterE5(clock), aliceAfterE4, now);

  it('is null for an untimed game', () => {
    expect(
      clockError(
        value('black', START_FEN, null),
        bobAfterE5(null),
        value('white', AFTER_E4, null),
        T0,
      ),
    ).toBeNull();
  });

  it('accepts the clock nextClock writes', () => {
    expect(check(honest)).toBeNull();
  });

  it('accepts a remainingMs off by up to the tolerance', () => {
    expect(check({ ...honest, remainingMs: honest.remainingMs + CLOCK_TOLERANCE_MS })).toBeNull();
  });

  it('rejects a remainingMs off by more than the tolerance', () => {
    expect(check({ ...honest, remainingMs: honest.remainingMs + CLOCK_TOLERANCE_MS + 1 })).toMatch(
      /remainingMs/,
    );
  });

  it('rejects a changed time control', () => {
    expect(check({ ...honest, incrementMs: 5_000 })).toBe('The time control changed');
    expect(check(null)).toBe('The time control changed');
  });

  it('rejects a move without movedAt', () => {
    expect(check({ ...honest, movedAt: undefined })).toBe('A timed move needs movedAt');
  });

  it('rejects a movedAt in the future or before my move', () => {
    expect(check({ ...honest, movedAt: at(9_000) })).toMatch(/movedAt/);
    expect(check({ ...honest, movedAt: at(-CLOCK_TOLERANCE_MS - 1) })).toMatch(/movedAt/);
  });

  it('rejects a move made after running out of time', () => {
    const late = INITIAL + CLOCK_TOLERANCE_MS;
    expect(check({ ...honest, remainingMs: INCREMENT, movedAt: at(late) }, T0 + late)).toBe(
      'Moved after running out of time',
    );
  });
});
