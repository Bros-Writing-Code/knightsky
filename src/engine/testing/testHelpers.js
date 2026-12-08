// Helpers shared by the engine's test files.
import { expect } from 'vitest';
import { applyMove } from '../gameState.js';

/**
 * Applies moves that must all be legal; fails the test otherwise.
 * @param {object} state - a game state
 * @param {...string} ucis - moves in UCI, e.g. "e2e4"
 * @returns {any} the state after the last move
 */
export function play(state, ...ucis) {
  for (const uci of ucis) {
    const result = applyMove(state, uci);
    expect(result, `${uci}: ${result.error}`).toMatchObject({ ok: true });
    state = result.value;
  }
  return state;
}

/**
 * Deep-freezes an object so any mutation throws in strict mode.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}
