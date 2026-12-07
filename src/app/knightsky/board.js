import { createBoard as createSharedBoard } from '../board/board.js';

/** The Play screen's board: the same board as the demo (#210), with its move callback. */
export function createBoard(element, { viewOnly, onMove }) {
  return createSharedBoard(element, {
    orientation: 'white',
    viewOnly,
    movable: { free: false, color: undefined, events: { after: onMove } },
    premovable: { enabled: false },
  });
}
