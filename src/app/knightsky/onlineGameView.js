import { loadGame } from '../chessground-demo/game.js';

const PHASES = {
  waiting: 'Waiting for the opponent to accept.',
  myTurn: 'Your move.',
  theirTurn: 'Waiting for the opponent to move.',
  sending: 'Sending your move…',
  ended: 'Game ended.',
};
const RESULTS = { win: 'You won', loss: 'You lost', draw: 'Draw' };

/** Convert a store snapshot into the existing game adapter and a user-facing status. */
export function onlineGameView(view) {
  const game = loadGame(view.pgn);
  const messages = [];
  if (view.outcome) {
    const reason = view.outcome.termination.replace(/([A-Z])/g, ' $1').toLowerCase();
    messages.push(`${RESULTS[view.outcome.result] ?? 'Game ended'}: ${reason}.`);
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
    movableColor: view.phase === 'myTurn' ? view.myColor : undefined,
  };
}
