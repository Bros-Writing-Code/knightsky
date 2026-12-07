import { describe, expect, it } from 'vitest';
import { loadTimeControl, saveTimeControl, timeControl } from '../timeControl.js';

describe('timeControl', () => {
  it('reads minutes and increment', () => {
    expect(timeControl('3+2')).toMatchObject({ initialSeconds: 180, incrementSeconds: 2 });
    expect(timeControl('none').initialSeconds).toBe(Infinity);
  });

  it('falls back to 10+0 for an unknown choice', () => {
    expect(timeControl('99+9').id).toBe('10+0');
    expect(timeControl(null).id).toBe('10+0');
  });

  it('remembers the choice for the session', () => {
    const values = new Map();
    const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
    expect(loadTimeControl(storage).id).toBe('10+0');
    saveTimeControl(storage, '15+10');
    expect(loadTimeControl(storage).id).toBe('15+10');
    expect(loadTimeControl(undefined).id).toBe('10+0');
  });
});
