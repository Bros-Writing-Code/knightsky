// @ts-check
/**
 * promotion.js — the in-board promotion picker, like lichess and chess.com (#140). When a pawn
 * reaches the last rank, a column of pieces drops from the promotion square: queen, knight,
 * rook, bishop, then ✕ to cancel. Shared by every board page; it gives back the same answer as
 * the old dialog, so the move code doesn't change.
 *
 * The pieces are Chessground `<piece>` elements, so they use the board's own piece set. Put the
 * picker inside the board element (the one Chessground turned into `.cg-wrap`).
 */
import './promotion.css';
import { isShortcut } from './shortcut.js';

/** @typedef {'white' | 'black'} ColorName */
/** @typedef {'q' | 'n' | 'r' | 'b'} PromotionPiece */
/** @typedef {{ piece: PromotionPiece, column: number, row: number }} PickerSlot */

/** The order shown from the promotion square outward. */
export const PICKER_ORDER = /** @type {const} */ (['q', 'n', 'r', 'b']);
const ROLES = { q: 'queen', n: 'knight', r: 'rook', b: 'bishop' };
const NAMES = { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' };
const SQUARE = 12.5; // percent of the board per square

/**
 * Where each choice goes, in screen squares (column 0 is the left edge, row 0 the top). The
 * column starts on the promotion square and runs toward the middle of the board, so it opens
 * downward when the square is at the top and upward when it's at the bottom.
 *
 * @param {string} square - The promotion square, such as `e8`.
 * @param {ColorName} orientation - Which side is at the bottom of the board.
 * @returns {{ slots: PickerSlot[], cancelRow: number, down: boolean }} `cancelRow` is the row
 *   right after the last piece.
 */
export function pickerLayout(square, orientation) {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square[1]) - 1;
  const column = orientation === 'white' ? file : 7 - file;
  const top = orientation === 'white' ? 7 - rank : rank;
  const down = top === 0;
  const step = down ? 1 : -1;
  const slots = PICKER_ORDER.map((piece, index) => ({ piece, column, row: top + step * index }));
  return { slots, cancelRow: top + step * PICKER_ORDER.length, down };
}

/**
 * Where keyboard focus goes from `index` after an arrow key, wrapping around. The ✕ button is
 * the last item.
 *
 * @param {number} index
 * @param {string} key
 * @param {number} count - How many buttons there are.
 * @param {boolean} down - Whether the column opens downward.
 * @returns {number | null} The new index, or null if the key doesn't move focus.
 */
export function nextFocus(index, key, count, down) {
  const forward = down ? 'ArrowDown' : 'ArrowUp';
  const back = down ? 'ArrowUp' : 'ArrowDown';
  if (key === forward) {
    return (index + 1) % count;
  }
  if (key === back) {
    return (index - 1 + count) % count;
  }
  return null;
}

/**
 * Creates the picker for one board.
 *
 * @param {HTMLElement} board - The board element, already set up by Chessground.
 */
export function createPromotionPicker(board) {
  /** @type {(() => void) | null} */
  let closeOpen = null;

  return {
    /**
     * Shows the picker and waits for a choice.
     *
     * @param {{ square: string, color: ColorName, orientation: ColorName }} options
     *   `color` is the side promoting, so the pieces are drawn in its colors.
     * @returns {Promise<PromotionPiece | null>} The choice, or null if cancelled.
     */
    ask({ square, color, orientation }) {
      closeOpen?.();
      return new Promise((resolve) => {
        const { slots, cancelRow, down } = pickerLayout(square, orientation);
        const overlay = document.createElement('div');
        overlay.className = 'promotion-picker';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-label', 'Promote pawn to');

        /** @param {PromotionPiece | null} choice */
        const finish = (choice) => {
          overlay.remove();
          document.removeEventListener('keydown', onKey, true);
          closeOpen = null;
          resolve(choice);
        };

        const buttons = slots.map(({ piece, column, row }) => {
          const button = placedButton(column, row, NAMES[piece]);
          const image = document.createElement('piece');
          image.className = `${ROLES[piece]} ${color}`;
          button.append(image);
          button.addEventListener('click', () => finish(piece));
          return button;
        });
        const cancel = placedButton(slots[0].column, cancelRow, 'Cancel');
        cancel.classList.add('cancel', down ? 'below' : 'above');
        cancel.textContent = '✕';
        cancel.addEventListener('click', () => finish(null));
        buttons.push(cancel);

        // A click anywhere else on the board cancels, like lichess.
        overlay.addEventListener('click', (event) => {
          if (event.target === overlay) {
            finish(null);
          }
        });

        /** @param {KeyboardEvent} event */
        function onKey(event) {
          if (isShortcut(event, 'Escape')) {
            event.preventDefault();
            finish(null);
            return;
          }
          const index = buttons.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
          const next = nextFocus(Math.max(index, 0), event.key, buttons.length, down);
          if (next !== null) {
            event.preventDefault();
            buttons[next].focus();
          }
        }

        overlay.append(...buttons);
        board.append(overlay);
        document.addEventListener('keydown', onKey, true);
        closeOpen = () => finish(null);
        buttons[0].focus();
      });
    },

    /** Closes the picker if it's open; a pending choice resolves to null. */
    close() {
      closeOpen?.();
    },
  };
}

/**
 * @param {number} column
 * @param {number} row
 * @param {string} label
 */
function placedButton(column, row, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.style.left = `${column * SQUARE}%`;
  button.style.top = `${row * SQUARE}%`;
  return button;
}
