// @ts-check
/**
 * gameOver.js — the panel shown over the board when a game ends (QoL 10 of #95): the result
 * and reason, plus Rematch, Copy PGN and Close. Shared by every board page; the page decides
 * what Rematch does and supplies the PGN.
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
 * Creates the panel for one board.
 *
 * @param {HTMLElement} board - The board element, already set up by Chessground.
 * @param {{ copy?: (text: string) => Promise<void> }} [options] - `copy` is replaceable for
 *   tests; it defaults to the clipboard.
 */
export function createGameOverPanel(board, { copy } = {}) {
  /** @type {HTMLElement | null} */
  let panel = null;

  /** @param {KeyboardEvent} event */
  function onKey(event) {
    if (event.key === 'Escape') {
      close();
    }
  }

  function close() {
    panel?.remove();
    panel = null;
    document.removeEventListener('keydown', onKey);
  }

  /**
   * @param {{ result: string, reason: string, pgn: string, onRematch: () => void }} game
   *   `result` is the headline ("White wins"), `reason` the detail ("by checkmate").
   */
  function show({ result, reason, pgn, onRematch }) {
    close();
    panel = document.createElement('div');
    panel.className = 'game-over';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'game-over-title');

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
        await (copy ?? ((text) => navigator.clipboard.writeText(text)))(pgn);
        copyButton.textContent = 'Copied!';
      } catch {
        copyButton.textContent = 'Copy failed';
      }
    });
    const closeButton = button('Close', close);

    const actions = document.createElement('div');
    actions.className = 'game-over-actions';
    actions.append(rematch, copyButton, closeButton);
    panel.append(title, detail, actions);
    board.append(panel);
    document.addEventListener('keydown', onKey);
    rematch.focus();
  }

  return { show, close, isOpen: () => panel !== null };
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
