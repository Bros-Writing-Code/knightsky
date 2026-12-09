// @ts-check
// A stand-in for Stockfish on the Play page's computer game, so a test can play a known line.
// The page loads Stockfish as a Web Worker from /stockfish/; this serves a tiny worker in its
// place that speaks just enough UCI (uci → uciok, isready → readyok) and answers each "go" with
// the next scripted move.

/** @typedef {import('@playwright/test').BrowserContext} BrowserContext */

/**
 * Makes the computer play `replies` in order, one per turn, e.g. ['e7e5', 'g8f6'].
 * Call it before the page opens.
 *
 * @param {BrowserContext} context
 * @param {string[]} replies UCI moves
 */
export async function scriptBot(context, replies) {
  const body = `
    const replies = ${JSON.stringify(replies)};
    onmessage = (event) => {
      const command = String(event.data);
      if (command === 'uci') postMessage('uciok');
      else if (command === 'isready') postMessage('readyok');
      else if (command.startsWith('go')) postMessage('bestmove ' + (replies.shift() ?? '(none)'));
    };
  `;
  await context.route('**/stockfish/*.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body }),
  );
}
