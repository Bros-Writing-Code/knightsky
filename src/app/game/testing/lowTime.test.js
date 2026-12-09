import { describe, expect, it } from 'vitest';
import { LOW_TIME_MS, createLowTimeWarner } from '../lowTime.js';

describe('createLowTimeWarner', () => {
  it('beeps once per drop under 10 s, and again after an undo takes it back above', () => {
    const left = { white: 9000, black: 60000 };
    const warner = createLowTimeWarner();
    const beeps = () => warner.check((color) => left[color], ['white', 'black']);
    expect(beeps()).toEqual(['white']);
    expect(beeps()).toEqual([]);
    left.white = 12000; // an undo gave the time back
    expect(beeps()).toEqual([]);
    left.white = 8000;
    expect(beeps()).toEqual(['white']);
  });

  it('stays quiet for a side that has flagged', () => {
    expect(createLowTimeWarner().check(() => 0, ['white'])).toEqual([]);
  });

  it('only beeps for the watched sides', () => {
    const low = () => 5000;
    expect(createLowTimeWarner().check(low, ['black'])).toEqual(['black']); // against the bot
    expect(createLowTimeWarner().check(low, ['white', 'black'])).toEqual(['white', 'black']); // PvP
  });

  it('warns again in a new game after reset()', () => {
    const warner = createLowTimeWarner();
    const low = () => 5000;
    expect(warner.check(low, ['white'])).toEqual(['white']);
    warner.reset();
    expect(warner.check(low, ['white'])).toEqual(['white']);
  });

  it('starts at 10 s', () => {
    const warner = createLowTimeWarner();
    expect(warner.check(() => LOW_TIME_MS, ['white'])).toEqual([]);
    expect(warner.check(() => LOW_TIME_MS - 1, ['white'])).toEqual(['white']);
  });
});
