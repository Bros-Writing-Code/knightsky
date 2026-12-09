// @ts-check
/**
 * gameOver.js — the panel shown when a game ends (QoL 10 of #95): the result and reason, plus
 * Rematch, Copy PGN and Close. Shared by every board page; the page decides what Rematch does
 * and supplies the PGN.
 *
 * It is a native <dialog> opened with showModal() (#196): the browser keeps focus inside it,
 * Escape closes it, and the page behind can't be used until it closes. Focus then goes back to
 * whatever had it before. It lives in <body>, not the board, so a board redraw (a flip) can't
 * remove it.
 */
import './gameOver.css';

/** @typedef {'white' | 'black'} ColorName */

/**
 * The PGN result token for an ended game.
 *
 * @param {ColorName | null} winner - null for a draw.
 * @returns {'1-0' | '0-1' | '1/2-1/2'}
 */
export function resultToken(winner) {
  if (winner === 'white') {
    return '1-0';
  }
  return winner === 'black' ? '0-1' : '1/2-1/2';
}

/**
 * Keeps Tab inside the panel: past the last button it wraps to the first, and Shift+Tab from the
 * first wraps to the last (#196). A modal <dialog> alone lets focus leave for the browser's own
 * controls.
 *
 * @param {Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>} event
 * @param {HTMLElement[]} buttons - In tab order.
 */
export function trapTab(event, buttons) {
  if (event.key !== 'Tab') {
    return;
  }
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  const edge = event.shiftKey ? first : last;
  if (document.activeElement === edge) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Creates the panel for one board page. */
export function createGameOverPanel() {
  /** @type {HTMLDialogElement | null} */
  let panel = null;

  /** Closes the panel if it's open; focus goes back where it was. */
  function close() {
    panel?.close(); // fires 'close', which tidies up
  }

  /**
   * @param {{ result: string, reason: string, pgn: string, onRematch: () => void,
   *   returnFocus?: HTMLElement | null }} game - returnFocus: where focus goes when the panel
   *   closes (#260); by default the element that had it before, if it can still take it.
   *   `result` is the headline ("White wins"), `reason` the detail ("by checkmate").
   */
  function show({ result, reason, pgn, onRematch, returnFocus = null }) {
    close();
    const previousFocus = /** @type {HTMLElement | null} */ (document.activeElement);
    const dialog = document.createElement('dialog');
    panel = dialog;
    dialog.className = 'game-over';
    dialog.setAttribute('aria-labelledby', 'game-over-title');
    // Escape (the browser's 'cancel') and every button end here.
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (panel !== dialog) {
        return; // a newer panel is open (the 'close' event comes a moment later); it has focus
      }
      panel = null;
      const target = [returnFocus, previousFocus].find(canTakeFocus);
      target?.focus();
    });

    const title = document.createElement('h2');
    title.id = 'game-over-title';
    title.textContent = result;
    const detail = document.createElement('p');
    detail.textContent = reason;

    const rematch = button('Rematch', () => {
      close();
      onRematch();
    });
    const copyButton = button('Copy PGN', async () => {
      try {
        await navigator.clipboard.writeText(pgn);
        copyButton.textContent = 'Copied!';
      } catch {
        copyButton.textContent = 'Copy failed';
      }
    });
    const closeButton = button('Close', close);

    const actions = document.createElement('div');
    actions.className = 'game-over-actions';
    actions.append(rematch, copyButton, closeButton);
    dialog.append(title, detail, actions);
    dialog.addEventListener('keydown', (event) =>
      trapTab(event, [rematch, copyButton, closeButton]),
    );
    document.body.append(dialog);
    dialog.showModal();
    rematch.focus();
  }

  return { show, close };
}

/**
 * @param {string} label
 * @param {() => void} onClick
 */
function button(label, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

/**
 * Whether focus can go back to this element: still on the page, not disabled and not hidden
 * (#260). A Resign button disabled by the game's end can't, so focus would be lost.
 * @param {HTMLElement | null | undefined} element
 * @returns {element is HTMLElement}
 */
export function canTakeFocus(element) {
  return Boolean(
    element?.isConnected &&
    !(/** @type {HTMLButtonElement} */ (element).disabled) &&
    !element.closest('[hidden]'),
  );
}
