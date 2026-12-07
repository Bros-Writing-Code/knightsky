import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RESIGN_ARMED,
  createAnnouncer,
  flipMessage,
  hintMessage,
  materialMessage,
  refusedMessage,
} from '../announcer.js';

describe('announcer messages', () => {
  it("says why a piece can't move", () => {
    expect(refusedMessage('check')).toBe("Can't move: your king is in check");
    expect(refusedMessage('pinned')).toBe("Can't move: that piece is pinned");
  });

  it('says the hint in words', () => {
    expect(hintMessage('knight', { to: 'f3', promotion: '' })).toBe('Hint: knight to f3');
    expect(hintMessage('pawn', { to: 'e8', promotion: 'q' })).toBe(
      'Hint: pawn to e8, promoting to a queen',
    );
  });

  it('says which side is at the bottom after a flip', () => {
    expect(flipMessage('black')).toBe('Board flipped, Black at the bottom');
    expect(flipMessage('white')).toBe('Board flipped, White at the bottom');
  });

  it('reads the captured pieces and the lead together', () => {
    expect(materialMessage({ captured: ['q', 'p'], plus: 9 })).toBe('Captured: queen, pawn. Up 9.');
    expect(materialMessage({ captured: ['n', 'p', 'p'], plus: 0 })).toBe(
      'Captured: knight, 2 pawns.',
    );
    expect(materialMessage({ captured: [], plus: 0 })).toBe('');
  });

  it('asks to press Resign again', () => {
    expect(RESIGN_ARMED).toBe('Confirm resign? Press again to resign.');
  });
});

describe('createAnnouncer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('puts a polite live region on the page and reads each message, even a repeat', () => {
    vi.useFakeTimers();
    const region = { className: '', textContent: '', attributes: {} };
    region.setAttribute = (name, value) => {
      region.attributes[name] = value;
    };
    vi.stubGlobal('document', { createElement: () => region });
    const parent = { append: vi.fn() };

    const announcer = createAnnouncer(/** @type {any} */ (parent));
    expect(parent.append).toHaveBeenCalledWith(region);
    expect(region.attributes['aria-live']).toBe('polite');
    expect(region.className).toBe('visually-hidden');

    announcer.say('Board flipped, Black at the bottom');
    expect(region.textContent).toBe('');
    vi.runAllTimers();
    expect(region.textContent).toBe('Board flipped, Black at the bottom');
    announcer.say('Board flipped, Black at the bottom');
    expect(region.textContent).toBe(''); // emptied, so the same text is read again
    vi.runAllTimers();
    expect(region.textContent).toBe('Board flipped, Black at the bottom');
  });
});
