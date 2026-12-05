import { describe, expect, it } from 'vitest';
import { screenPosition } from '../kingAlert.js';

describe('screenPosition', () => {
  it('places squares for both orientations', () => {
    expect(screenPosition('e1', 'white')).toEqual({ column: 4, row: 7 });
    expect(screenPosition('e1', 'black')).toEqual({ column: 3, row: 0 });
    expect(screenPosition('a8', 'white')).toEqual({ column: 0, row: 0 });
  });
});
