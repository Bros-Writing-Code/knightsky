import { describe, expect, it } from 'vitest';
import { isShortcut } from '../shortcut.js';

/**
 * @param {string} key
 * @param {{ ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, repeat?: boolean,
 *   tagName?: string }} [options]
 */
const press = (key, { tagName = 'BODY', ...flags } = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  ...flags,
  target: /** @type {EventTarget} */ (/** @type {unknown} */ ({ tagName })),
});

describe('isShortcut', () => {
  it('matches the key in either case', () => {
    expect(isShortcut(press('f'), 'f')).toBe(true);
    expect(isShortcut(press('F'), 'f')).toBe(true);
    expect(isShortcut(press('g'), 'f')).toBe(false);
  });

  it('leaves Ctrl and Cmd shortcuts to the browser', () => {
    expect(isShortcut(press('f', { ctrlKey: true }), 'f')).toBe(false);
    expect(isShortcut(press('f', { metaKey: true }), 'f')).toBe(false);
  });

  it('ignores Alt and a key held down (#196)', () => {
    expect(isShortcut(press('f', { altKey: true }), 'f')).toBe(false);
    expect(isShortcut(press('f', { repeat: true }), 'f')).toBe(false);
  });

  it('ignores a letter typed into a form field', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(isShortcut(press('f', { tagName }), 'f')).toBe(false);
    }
    expect(isShortcut(press('f', { tagName: 'BUTTON' }), 'f')).toBe(true);
  });

  it('takes Escape anywhere, even from a form field', () => {
    expect(isShortcut(press('Escape'), 'Escape')).toBe(true);
    expect(isShortcut(press('Escape', { tagName: 'SELECT' }), 'Escape')).toBe(true);
    expect(isShortcut(press('Enter'), 'Escape')).toBe(false);
  });
});
