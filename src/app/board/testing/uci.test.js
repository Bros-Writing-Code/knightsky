import { describe, expect, it } from 'vitest';
import { parseUci } from '../uci.js';

describe('parseUci', () => {
  it('reads the squares of a move', () => {
    expect(parseUci('g1f3')).toEqual({ from: 'g1', to: 'f3', promotion: '' });
  });

  it('reads the promotion piece', () => {
    expect(parseUci('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(parseUci('b2a1n').promotion).toBe('n');
  });

  it('refuses anything that is not a UCI move', () => {
    for (const bad of ['', 'e2', 'e2e9', 'e7e8k', 'e2e4 ', 'Nf3']) {
      expect(() => parseUci(bad)).toThrow(/Invalid UCI move/);
    }
  });
});
