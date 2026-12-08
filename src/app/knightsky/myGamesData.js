// @ts-check
// Adapts the validated online store to My games cards, without DOM or network access.
import { GameStatetoFEN, moveToUCI, replayPGN } from '../../engine/index.js';
import { parseUci } from '../board/uci.js';

/**
 * Builds cards from ongoing games. Time controls identify timed games; their current clocks are read separately by the view.
 * Untimed games have no correspondence deadline.
 * @param {import('../online/onlineGames.js').OnlineGame[]} games
 * @param {Map<string, import('./myGamesModel.js').Opponent>} opponents
 * @returns {{ live: import('./myGamesModel.js').LiveGame[], correspondence: import('./myGamesModel.js').CorrespondenceGame[] }}
 */
export function gameCards(games, opponents) {
  /** @type {import('./myGamesModel.js').LiveGame[]} */
  const live = [];
  /** @type {import('./myGamesModel.js').CorrespondenceGame[]} */
  const correspondence = [];
  for (const game of games) {
    if (game.phase === 'ended') {
      continue;
    }
    const replayed = replayPGN(game.pgn);
    if (!replayed.ok) {
      continue;
    }
    const state = replayed.value;
    const last = state.moveHistory.at(-1);
    const uci = last ? moveToUCI(last) : '';
    const squares = uci ? parseUci(uci) : null;
    const waiting = game.phase === 'waiting';
    const sending = game.phase === 'sending';
    const common = {
      id: game.gameId,
      href: `../play.html?game=${encodeURIComponent(game.gameId)}`,
      opponent: opponents.get(game.opponentDid) ?? { name: game.opponentDid, handle: '' },
      fen: GameStatetoFEN(state),
      lastMove: squares ? [squares.from, squares.to] : [],
      yourColor: game.myColor,
      yourTurn: game.phase === 'myTurn',
      phaseLabel: waiting ? 'Awaiting acceptance' : sending ? 'Sending move' : undefined,
    };
    if (game.timeControl) {
      live.push({
        ...common,
        control: `${game.timeControl.initialMs / 60000} min + ${game.timeControl.incrementMs / 1000} sec`,
        moveNumber: state.fullmoveNumber,
        yourClockMs: null,
        theirClockMs: null,
      });
    } else {
      correspondence.push({
        ...common,
        lastMoveText: uci ? `Last move: ${uci}` : 'No moves yet',
        msLeft: null,
      });
    }
  }
  return { live, correspondence };
}
