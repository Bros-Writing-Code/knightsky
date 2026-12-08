import { describe, expect, it } from 'vitest';
import { COLOR_NAMES, opposite } from '../colors.js';

describe('colors', () => {
  it("names the engine's sides", () => {
    expect(COLOR_NAMES.w).toBe('white');
    expect(COLOR_NAMES.b).toBe('black');
  });

  it('gives the other side', () => {
    expect(opposite('white')).toBe('black');
    expect(opposite('black')).toBe('white');
  });
});
