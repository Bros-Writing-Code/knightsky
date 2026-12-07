import { describe, expect, it } from 'vitest';
import { resultToken } from '../gameOver.js';

describe('resultToken', () => {
  it('gives the PGN result for each outcome', () => {
    expect(resultToken('white')).toBe('1-0');
    expect(resultToken('black')).toBe('0-1');
    expect(resultToken(null)).toBe('1/2-1/2');
  });
});
