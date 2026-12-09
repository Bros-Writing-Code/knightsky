import { describe, expect, it } from 'vitest';
import { sessionSetting } from '../sessionSetting.js';

/** A stand-in for sessionStorage. */
function memoryStorage() {
  const items = new Map();
  return {
    getItem: (/** @type {string} */ key) => items.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) => void items.set(key, value),
  };
}

const blocked = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('SecurityError');
  },
};

describe('sessionSetting', () => {
  it('saves a value and loads it back', () => {
    const storage = memoryStorage();
    sessionSetting('knightsky.test', storage).save('42');
    expect(sessionSetting('knightsky.test', storage).load()).toBe('42');
  });

  it('loads null when nothing was saved', () => {
    expect(sessionSetting('knightsky.test', memoryStorage()).load()).toBeNull();
  });

  it('keeps each key separate', () => {
    const storage = memoryStorage();
    sessionSetting('a', storage).save('1');
    expect(sessionSetting('b', storage).load()).toBeNull();
  });

  it('carries on when storage is blocked or missing', () => {
    expect(sessionSetting('knightsky.test', blocked).load()).toBeNull();
    expect(() => sessionSetting('knightsky.test', blocked).save('1')).not.toThrow();
    expect(sessionSetting('knightsky.test', undefined).load()).toBeNull();
    expect(() => sessionSetting('knightsky.test', undefined).save('1')).not.toThrow();
  });
});
