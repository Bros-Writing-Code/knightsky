import { loadGame } from '../game/game.js';

const PHASES = {
  waiting: 'Waiting for the opponent to accept.',
  myTurn: 'Your move.',
  theirTurn: 'Waiting for the opponent to move.',
  sending: 'Sending your move…',
  ended: 'Game ended.',
};
const RESULTS = { win: 'You won', loss: 'You lost', draw: 'Draw' };

/**
 * Convert a store snapshot into the existing game adapter and a user-facing status.
 *
 * @param {import('../online/onlineGames.js').OnlineGame} view
 * @param {import('../../atproto/clock.js').ClockState | null} [clock] from the store's clock();
 *   once a side has run out of time nobody can move (#65) until the game ends on time (#178).
 */
export function onlineGameView(view, clock = null) {
  const game = loadGame(view.pgn);
  const messages = [];
  const flagged = shownFlag(view, clock);
  if (view.outcome) {
    const reason = view.outcome.termination.replace(/([A-Z])/g, ' $1').toLowerCase();
    messages.push(`${RESULTS[view.outcome.result] ?? 'Game ended'}: ${reason}.`);
  } else if (flagged) {
    messages.push(
      flagged === view.myColor ? 'You ran out of time.' : 'Your opponent ran out of time.',
    );
  } else {
    messages.push(PHASES[view.phase] ?? 'Waiting for game status.');
  }
  if (view.rejection) {
    messages.push(
      `Your move was rejected: ${view.rejection.reason}${view.rejection.message ? ` — ${view.rejection.message}` : ''}.`,
    );
  }
  if (view.refused) {
    messages.push(`The opponent's update was rejected: ${view.refused}.`);
  }
  if (view.error) {
    messages.push(`Your move was not sent: ${view.error.message}.`);
  }
  if (view.drawOffered) {
    // The next move by either side ends the offer: mine declines it, theirs withdraws it (#116).
    messages.push(
      view.phase === 'myTurn'
        ? 'Your opponent offers a draw. Accept it, or move to decline.'
        : 'Your opponent offers a draw. You can accept it until they move.',
    );
  }
  return {
    game,
    status: messages.join(' '),
    movableColor: view.phase === 'myTurn' && !flagged ? view.myColor : undefined,
    flagged,
  };
}

/**
 * The game header's format line, e.g. "Online · 3+2" (minutes + seconds added per move).
 *
 * @param {{ initialMs: number, incrementMs: number } | null} timeControl
 */
export function timeControlText(timeControl) {
  if (!timeControl) {
    return 'Correspondence · no time limit';
  }
  return `Online · ${timeControl.initialMs / 60000}+${timeControl.incrementMs / 1000}`;
}

/**
 * Who the page shows as out of time: a side past the tolerance (`flagged`), or me as soon as my
 * own clock reaches 0:00. The tolerance is for the opponent's claim (device clocks and network
 * delay), not extra time to move in: a move or premove made in it could cross the opponent's
 * timeout claim, and each side would then reject the other's record.
 *
 * @param {import('../online/onlineGames.js').OnlineGame} view
 * @param {import('../../atproto/clock.js').ClockState | null} [clock]
 * @returns {import('../../atproto/records.js').PlayerColor | null}
 */
export function shownFlag(view, clock = null) {
  if (view.outcome || !clock) {
    return null;
  }
  const mineAtZero = clock.running === view.myColor && clock[view.myColor] === 0;
  return clock.flagged ?? (mineAtZero ? view.myColor : null);
}
