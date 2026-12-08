import { createBoard as createSharedBoard } from '../board/board.js';

/** The Play screen's board: the same board as the demo (#210), with its move callback. */
export function createBoard(element, { viewOnly, onMove, onSelect, onPremove }) {
  return createSharedBoard(element, {
    orientation: 'white',
    viewOnly,
    events: { select: onSelect },
    movable: { free: false, color: undefined, events: { after: onMove } },
    premovable: { enabled: false, events: { set: onPremove } },
  });
}
