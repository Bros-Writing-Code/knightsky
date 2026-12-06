import { Chessground } from '@lichess-org/chessground';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';

/** Set up the same Chessground assets and move callback used by the demo. */
export function createBoard(element, { viewOnly, onMove }) {
  return Chessground(element, {
    orientation: 'white',
    viewOnly,
    movable: { free: false, color: undefined, events: { after: onMove } },
    premovable: { enabled: false },
  });
}
