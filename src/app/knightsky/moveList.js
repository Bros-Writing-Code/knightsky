import { applyMove, createGame, moveToUCI, replayPGN, toSAN } from '../../engine/index.js';

/** Render the same canonical moves the engine accepted, without PGN tags or comments. */
export function renderMoveList(list, emptyMessage, pgn) {
  list.replaceChildren();
  const replayed = replayPGN(pgn);
  let position = createGame();
  const moves = [];
  if (replayed.ok) {
    for (const move of replayed.value.moveHistory) {
      const uci = moveToUCI(move);
      moves.push(toSAN(position, uci));
      const next = applyMove(position, uci);
      if (!next.ok) {
        break;
      }
      position = next.value;
    }
  }
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement('li');
    row.className = 'move-row';
    for (const value of [`${i / 2 + 1}.`, moves[i], moves[i + 1] || '']) {
      const cell = document.createElement('span');
      cell.textContent = value;
      row.append(cell);
    }
    list.append(row);
  }
  emptyMessage.hidden = moves.length > 0;
  list.scrollTop = list.scrollHeight;
}
