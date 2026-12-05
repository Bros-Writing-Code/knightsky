// @ts-check
/**
 * confirmButton.js — a button that needs two clicks, for actions that can't be undone such as
 * resigning (QoL 14 of #95). The first click changes its label to ask for confirmation; a
 * second click within a few seconds does the action. Shared by every board page.
 */

/**
 * @param {Pick<HTMLElement, 'textContent' | 'addEventListener' | 'classList'>} button
 * @param {{ label: string, confirmLabel: string, onConfirm: () => void, timeoutMs?: number }}
 *   options - `timeoutMs` (default 3000) is how long the button waits for the second click.
 */
export function createConfirmButton(button, { label, confirmLabel, onConfirm, timeoutMs = 3000 }) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;

  function reset() {
    if (timer) {
      clearTimeout(timer);
    }
    timer = null;
    button.textContent = label;
    button.classList.remove('confirming');
  }

  button.addEventListener('click', () => {
    if (timer) {
      reset();
      onConfirm();
      return;
    }
    button.textContent = confirmLabel;
    button.classList.add('confirming');
    timer = setTimeout(reset, timeoutMs);
  });
  reset();

  return {
    /** Goes back to the first state, e.g. after a move or a new game. */
    reset,
    /** @returns {boolean} Whether it's waiting for the second click. */
    isArmed: () => timer !== null,
  };
}
