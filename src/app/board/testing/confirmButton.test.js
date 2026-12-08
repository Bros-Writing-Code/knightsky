import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConfirmButton } from '../confirmButton.js';

function fakeButton() {
  const classes = new Set();
  let onClick = () => {};
  return {
    textContent: '',
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      has: (c) => classes.has(c),
    },
    addEventListener: (_type, handler) => {
      onClick = handler;
    },
    click: () => onClick(),
  };
}

describe('createConfirmButton', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const button = fakeButton();
    const onConfirm = vi.fn();
    const confirm = createConfirmButton(button, {
      label: 'Resign',
      confirmLabel: 'Confirm resign?',
      onConfirm,
    });
    return { button, onConfirm, confirm };
  };

  it('needs two clicks', () => {
    const { button, onConfirm } = setup();
    button.click();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(button.textContent).toBe('Confirm resign?');
    expect(button.classList.has('confirming')).toBe(true); // styled so it looks armed
    button.click();
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(button.textContent).toBe('Resign');
    expect(button.classList.has('confirming')).toBe(false);
  });

  it('forgets the first click after 3 seconds', () => {
    const { button, onConfirm } = setup();
    button.click();
    vi.advanceTimersByTime(3000);
    expect(button.textContent).toBe('Resign');
    button.click();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('can be reset, e.g. after a move', () => {
    const { button, onConfirm, confirm } = setup();
    button.click();
    confirm.reset();
    expect(button.textContent).toBe('Resign');
    button.click();
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it('tells onArm when it is waiting for the second click (#196)', () => {
    const button = fakeButton();
    const onArm = vi.fn();
    createConfirmButton(button, {
      label: 'Resign',
      confirmLabel: 'Confirm resign?',
      onConfirm: vi.fn(),
      onArm,
    });
    button.click();
    expect(onArm).toHaveBeenCalledTimes(1);
    button.click(); // confirming doesn't arm it again
    expect(onArm).toHaveBeenCalledTimes(1);
  });

  it('acts on one click when there is nothing to confirm', () => {
    const button = fakeButton();
    const onConfirm = vi.fn();
    let inGame = false;
    createConfirmButton(button, {
      label: 'New game',
      confirmLabel: 'End game?',
      onConfirm,
      needsConfirm: () => inGame,
    });
    button.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    inGame = true;
    button.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button.textContent).toBe('End game?');
    button.click();
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
