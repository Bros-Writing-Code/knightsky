import { describe, it, expect } from 'vitest';
import { createClock, lowTimeBeeps } from '../clock.js';

const INITIAL_SECONDS = 600;
const INITIAL_MS = 600000;

function setup() {
  let time = 0;
  const clock = createClock({ initialSeconds: INITIAL_SECONDS, now: () => time });
  const advance = (ms) => {
    time += ms;
  };
  return { clock, advance };
}

describe('createClock', () => {
  it('starts full and not running', () => {
    const { clock, advance } = setup();
    advance(5000);
    expect(clock.remaining('white')).toBe(INITIAL_MS);
    expect(clock.remaining('black')).toBe(INITIAL_MS);
    expect(clock.flagged()).toBeNull();
  });

  it('charges elapsed time to the running side only', () => {
    const { clock, advance } = setup();
    clock.start('white');
    advance(3000);
    expect(clock.remaining('white')).toBe(INITIAL_MS - 3000);
    expect(clock.remaining('black')).toBe(INITIAL_MS);
  });

  it('charges the previous side when switching sides', () => {
    const { clock, advance } = setup();
    clock.start('white');
    advance(3000);
    clock.start('black');
    advance(2000);
    expect(clock.remaining('white')).toBe(INITIAL_MS - 3000);
    expect(clock.remaining('black')).toBe(INITIAL_MS - 2000);
  });

  it('freezes both sides on stop', () => {
    const { clock, advance } = setup();
    clock.start('white');
    advance(3000);
    clock.stop();
    advance(10000);
    expect(clock.remaining('white')).toBe(INITIAL_MS - 3000);
    expect(clock.remaining('black')).toBe(INITIAL_MS);
  });

  it('returns both sides to full time on reset', () => {
    const { clock, advance } = setup();
    clock.start('white');
    advance(3000);
    clock.reset();
    advance(10000);
    expect(clock.remaining('white')).toBe(INITIAL_MS);
    expect(clock.remaining('black')).toBe(INITIAL_MS);
  });

  it('flags the side that reaches zero', () => {
    const { clock, advance } = setup();
    clock.start('black');
    advance(INITIAL_MS - 1);
    expect(clock.flagged()).toBeNull();
    advance(1);
    expect(clock.flagged()).toBe('black');
  });

  it('never goes below zero', () => {
    const { clock, advance } = setup();
    clock.start('white');
    advance(INITIAL_MS + 5000);
    expect(clock.remaining('white')).toBe(0);
    clock.stop();
    expect(clock.remaining('white')).toBe(0);
  });

  it('adds the increment to the side that just moved', () => {
    let time = 0;
    const clock = createClock({ initialSeconds: 180, incrementSeconds: 2, now: () => time });
    clock.start('white');
    time += 5000;
    clock.start('black'); // White moved: -5 s, +2 s
    expect(clock.remaining('white')).toBe(180000 - 5000 + 2000);
    clock.start('black'); // same side again (e.g. after an undo): no increment
    expect(clock.remaining('black')).toBe(180000);
  });

  it("gives White's first move the increment too, before the clock has run", () => {
    const clock = createClock({ initialSeconds: 180, incrementSeconds: 2, now: () => 0 });
    clock.start('black'); // White's first move, played before the clock ever ran
    expect(clock.remaining('white')).toBe(180000 + 2000);
    clock.reset();
    clock.start('white'); // a new game where the clock starts on White's turn: nothing earned
    expect(clock.remaining('black')).toBe(180000);
  });

  it('switches time control on reset', () => {
    const { clock } = setup();
    clock.reset({ initialSeconds: 60, incrementSeconds: 0 });
    expect(clock.remaining('white')).toBe(60000);
  });

  it('never flags without a clock', () => {
    let time = 0;
    const clock = createClock({ initialSeconds: Infinity, now: () => time });
    clock.start('white');
    time += 1e9;
    expect(clock.flagged()).toBeNull();
  });

  it('puts back a snapshot, then runs again without an increment', () => {
    let time = 0;
    const clock = createClock({ initialSeconds: 180, incrementSeconds: 2, now: () => time });
    clock.start('white');
    time += 4000;
    const saved = clock.snapshot();
    expect(saved).toEqual({ white: 176000, black: 180000 });
    clock.start('black'); // White moved: +2 s
    time += 7000;
    clock.restore(saved); // undo: back to before White's move
    expect(clock.snapshot()).toEqual(saved);
    clock.start('white');
    time += 1000;
    expect(clock.remaining('white')).toBe(175000);
    expect(clock.remaining('black')).toBe(180000);
  });
});

describe('lowTimeBeeps', () => {
  it('beeps once per drop under 10 s, and again after an undo takes it back above', () => {
    const left = { white: 9000, black: 60000 };
    const warned = new Set();
    const beeps = () => lowTimeBeeps((color) => left[color], warned, ['white', 'black']);
    expect(beeps()).toEqual(['white']);
    expect(beeps()).toEqual([]);
    left.white = 12000; // an undo gave the time back
    expect(beeps()).toEqual([]);
    left.white = 8000;
    expect(beeps()).toEqual(['white']);
  });

  it('stays quiet for a side that has flagged', () => {
    expect(lowTimeBeeps(() => 0, new Set(), ['white'])).toEqual([]);
  });

  it('only beeps for the watched sides', () => {
    const low = () => 5000;
    expect(lowTimeBeeps(low, new Set(), ['black'])).toEqual(['black']); // against the bot
    expect(lowTimeBeeps(low, new Set(), ['white', 'black'])).toEqual(['white', 'black']); // PvP
  });
});
