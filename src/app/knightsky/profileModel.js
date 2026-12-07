import { GameStatetoFEN, replayPGN } from '../../engine/index.js';

const ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

export function startedAt(uri) {
  const key = uri.split('/').pop();
  if (!/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(key)) {
    return null;
  }
  let value = 0n;
  for (const char of key) {
    value = value * 32n + BigInt(ALPHABET.indexOf(char));
  }
  const date = new Date(Number((value >> 10n) / 1000n));
  return Number.isFinite(date.getTime()) ? date : null;
}

export function finishedGames(records) {
  return records.filter(
    ({ value }) =>
      value?.status === 'ended' &&
      ['win', 'draw', 'loss'].includes(value.result) &&
      ['white', 'black'].includes(value.color) &&
      typeof value.opponent === 'string' &&
      typeof value.pgn === 'string' &&
      typeof value.termination === 'string',
  );
}

export function gameStats(games) {
  return {
    total: games.length,
    wins: games.filter((g) => g.value.result === 'win').length,
    draws: games.filter((g) => g.value.result === 'draw').length,
    losses: games.filter((g) => g.value.result === 'loss').length,
  };
}

export function inspectGame(record) {
  const { pgn, fen } = record.value;
  const replay = replayPGN(pgn);
  if (!replay.ok || GameStatetoFEN(replay.value) !== fen) {
    return null;
  }
  return replay.value.moveHistory.length;
}

export function exportPGN(record, player, opponent) {
  const { color, result, pgn } = record.value;
  const token =
    result === 'draw' ? '1/2-1/2' : (result === 'win') === (color === 'white') ? '1-0' : '0-1';
  const escape = (value) =>
    String(value)
      .replace(/[\r\n]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"');
  const tags = {
    Event: 'Knightsky',
    Site: 'Knightsky',
    Date: '????.??.??',
    Round: '?',
    White: color === 'white' ? player : opponent,
    Black: color === 'black' ? player : opponent,
    Result: token,
  };
  // Stored PGN is canonical mainline move text, without tags or result.
  return (
    Object.entries(tags)
      .map(([k, v]) => `[${k} "${escape(v)}"]`)
      .join('\n') +
    '\n\n' +
    pgn
      .trim()
      .replace(/(?:1-0|0-1|1\/2-1\/2|\*)$/, '')
      .trim() +
    ' ' +
    token +
    '\n'
  );
}
