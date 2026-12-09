import { afterEach, describe, expect, it, vi } from 'vitest';
import { canTakeFocus, resultToken, trapTab } from '../gameOver.js';

describe('resultToken', () => {
  it('gives the PGN result for each outcome', () => {
    expect(resultToken('white')).toBe('1-0');
    expect(resultToken('black')).toBe('0-1');
    expect(resultToken(null)).toBe('1/2-1/2');
  });
});

describe('trapTab', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Three stand-in buttons; focus() makes one the active element. */
  function setup(focused) {
    const doc = { activeElement: null };
    vi.stubGlobal('document', doc);
    const buttons = ['Rematch', 'Copy PGN', 'Close'].map((name) => {
      const button = { name, focus: () => (doc.activeElement = button) };
      return button;
    });
    buttons[focused].focus();
    return { buttons, doc };
  }

  const tab = (shiftKey = false) => ({ key: 'Tab', shiftKey, preventDefault: vi.fn() });

  it('wraps Tab from the last button to the first (#196)', () => {
    const { buttons, doc } = setup(2);
    const event = tab();
    trapTab(event, buttons);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement.name).toBe('Rematch');
  });

  it('wraps Shift+Tab from the first button to the last', () => {
    const { buttons, doc } = setup(0);
    trapTab(tab(true), buttons);
    expect(doc.activeElement.name).toBe('Close');
  });

  it('leaves Tab alone between buttons, and other keys', () => {
    const { buttons, doc } = setup(1);
    const event = tab();
    trapTab(event, buttons);
    trapTab({ key: 'Enter', shiftKey: false, preventDefault: vi.fn() }, buttons);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(doc.activeElement.name).toBe('Copy PGN');
  });
});

describe('canTakeFocus (#260)', () => {
  const element = ({ connected = true, disabled = false, hidden = false } = {}) =>
    /** @type {HTMLElement} */ (
      /** @type {unknown} */ ({
        isConnected: connected,
        disabled,
        closest: (selector) => (selector === '[hidden]' && hidden ? {} : null),
      })
    );

  it('takes an element still on the page, enabled and shown', () => {
    expect(canTakeFocus(element())).toBe(true);
  });

  it('skips a disabled button, like Resign once the game has ended', () => {
    expect(canTakeFocus(element({ disabled: true }))).toBe(false);
  });

  it('skips a hidden element, one no longer on the page, and none at all', () => {
    expect(canTakeFocus(element({ hidden: true }))).toBe(false);
    expect(canTakeFocus(element({ connected: false }))).toBe(false);
    expect(canTakeFocus(null)).toBe(false);
  });
});
