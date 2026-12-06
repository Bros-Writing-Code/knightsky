/** Render a read-only list from the PGN produced by the local game. */
export function renderMoveList(list, emptyMessage, pgn) {
  list.replaceChildren();
  const moves = pgn
    .replace(/\d+\.(\.\.)?/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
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
