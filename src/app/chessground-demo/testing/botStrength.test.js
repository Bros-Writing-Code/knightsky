import { describe, expect, it } from 'vitest';
import { ELO_RANGE } from '../../../bot/stockfish.js';
import {
  DEFAULT_ELO,
  botLevel,
  clampElo,
  loadElo,
  opponentLabel,
  saveElo,
} from '../botStrength.js';

describe('botLevel', () => {
  it('passes presets through and turns the slider into { elo }', () => {
    expect(botLevel('hard', 2000)).toBe('hard');
    expect(botLevel('elo', 2000)).toEqual({ elo: 2000 });
  });
});

describe('opponentLabel', () => {
  it('names presets and marks Elo as approximate', () => {
    expect(opponentLabel('easy', 1800)).toBe('vs Bot Easy');
    expect(opponentLabel('elo', 1800)).toBe('vs Stockfish ≈1800');
  });
});

describe('clampElo', () => {
  it('keeps the Elo inside the bot range, on the slider step', () => {
    expect(clampElo(100)).toBe(ELO_RANGE.min);
    expect(clampElo(9999)).toBe(ELO_RANGE.max);
    expect(clampElo(1834)).toBe(1830);
    expect(clampElo(Number.NaN)).toBe(DEFAULT_ELO);
  });
});

describe('loadElo and saveElo', () => {
  const memory = () => {
    const values = new Map();
    return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  };

  it('remembers the last choice', () => {
    const storage = memory();
    expect(loadElo(storage)).toBe(DEFAULT_ELO);
    saveElo(storage, 2220);
    expect(loadElo(storage)).toBe(2220);
  });

  it('falls back to the default when storage is missing or blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(loadElo(undefined)).toBe(DEFAULT_ELO);
    expect(loadElo(blocked)).toBe(DEFAULT_ELO);
    expect(() => saveElo(blocked, 2000)).not.toThrow();
  });
});
