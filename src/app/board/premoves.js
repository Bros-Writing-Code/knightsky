// @ts-check
/**
 * premoves.js — several premoves in a row (#139), like chess.com: Chessground keeps only one, so
 * each one it makes is taken into this queue at once. The queued pieces are moved on the board,
 * so the next premove starts from where they will be, and each queued move gets a faint arrow.
 *
 * After the opponent's move, the page asks next() for the first queued move: it is played if it
 * is legal now, otherwise the whole queue is dropped (the rest built on it). A premove onto the
 * last rank promotes to a queen. Shared by every board page.
 */

/** @typedef {import('@lichess-org/chessground/api').Api} Api */
/** @typedef {import('@lichess-org/chessground/types').Key} Key */
/** @typedef {{ from: Key, to: Key }} Premove */

/** At most this many premoves wait at once; more are ignored. */
export const MAX_PREMOVES = 10;

/**
 * @param {Pick<Api, 'cancelPremove' | 'setPieces' | 'setAutoShapes' | 'state'>} ground
 */
export function createPremoveQueue(ground) {
  /** @type {Premove[]} */
  let queue = [];

  const drawArrows = () =>
    ground.setAutoShapes(
      queue.map(({ from, to }) => ({ orig: from, dest: to, brush: 'paleGrey' })),
    );

  /** @param {Premove} premove */
  function movePiece({ from, to }) {
    const piece = ground.state.pieces.get(from);
    if (piece) {
      ground.setPieces(
        new Map([
          [to, piece],
          [from, undefined],
        ]),
      );
    }
  }

  return {
    /**
     * Takes Chessground's premove into the queue; use it as `premovable.events.set`.
     *
     * @param {Key} from
     * @param {Key} to
     */
    add(from, to) {
      ground.cancelPremove();
      if (queue.length >= MAX_PREMOVES) {
        return;
      }
      queue.push({ from, to });
      movePiece({ from, to });
      drawArrows();
    },

    /** Puts the queued moves back on the board after it was redrawn from the real position. */
    redraw() {
      if (queue.length > 0) {
        queue.forEach(movePiece);
        drawArrows();
      }
    },

    /**
     * The first queued move, to play now that it's my turn, if it's legal; otherwise null, and
     * the whole queue is dropped.
     *
     * @param {{ legalMoves(): Map<string, string[]>, isPromotion(from: string, to: string): boolean }} game
     * @returns {{ from: Key, to: Key, promotion: '' | 'q' } | null}
     */
    next(game) {
      const first = queue.shift();
      if (!first) {
        return null;
      }
      if (!game.legalMoves().get(first.from)?.includes(first.to)) {
        queue = [];
        return null;
      }
      return { ...first, promotion: game.isPromotion(first.from, first.to) ? 'q' : '' };
    },

    /** Drops every queued premove. Redraw the board afterwards to put the pieces back. */
    clear() {
      queue = [];
    },

    /** How many premoves are waiting. */
    get size() {
      return queue.length;
    },
  };
}
