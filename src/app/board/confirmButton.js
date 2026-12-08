// @ts-check
/**
 * confirmButton.js — a button that needs two clicks, for actions that can't be undone such as
 * resigning (QoL 14 of #95). The first click changes its label to ask for confirmation; a
 * second click within a few seconds does the action. Shared by every board page.
 */

import './confirmButton.css';

/** How long the button waits for the second click. */
const CONFIRM_MS = 3000;

/**
 * @param {Pick<HTMLElement, 'textContent' | 'addEventListener' | 'classList'>} button
 * @param {{ label: string, confirmLabel: string, onConfirm: () => void, onArm?: () => void,
 *   needsConfirm?: () => boolean }} options - `onArm` runs on the first click, e.g. to announce
 *   the question (#196). When `needsConfirm` returns false (nothing to lose, e.g. no game in
 *   progress), one click does the action.
 */
export function createConfirmButton(
  button,
  { label, confirmLabel, onConfirm, onArm, needsConfirm = () => true },
) {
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
    if (timer || !needsConfirm()) {
      reset();
      onConfirm();
      return;
    }
    button.textContent = confirmLabel;
    button.classList.add('confirming');
    timer = setTimeout(reset, CONFIRM_MS);
    onArm?.();
  });
  reset();

  return {
    /** Goes back to the first state, e.g. after a move or a new game. */
    reset,
  };
}
