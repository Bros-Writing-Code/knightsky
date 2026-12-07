import { describe, expect, it } from 'vitest';
import { SQUARE, screenPosition } from '../geometry.js';

describe('screenPosition', () => {
  it('places squares for both orientations', () => {
    expect(screenPosition('e1', 'white')).toEqual({ column: 4, row: 7 });
    expect(screenPosition('e1', 'black')).toEqual({ column: 3, row: 0 });
    expect(screenPosition('a8', 'white')).toEqual({ column: 0, row: 0 });
  });

  it('puts the corners at the corners', () => {
    expect(screenPosition('h1', 'white')).toEqual({ column: 7, row: 7 });
    expect(screenPosition('h1', 'black')).toEqual({ column: 0, row: 0 });
    expect(screenPosition('a8', 'black')).toEqual({ column: 7, row: 7 });
  });
});

describe('SQUARE', () => {
  it('is an eighth of the board', () => {
    expect(SQUARE * 8).toBe(100);
  });
});
