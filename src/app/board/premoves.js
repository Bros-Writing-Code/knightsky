// @ts-check
/**
 * premoves.js — several premoves in a row (#139), like chess.com: Chessground keeps only one, so
 * each one it makes is taken into this queue at once. The board shows the real position with the
 * queued moves made on it (pages draw it with fen()), and each queued move gets a faint arrow.
 *
 * After the opponent's move, the page asks next() for the first queued move: it is played if it
 * is legal now, otherwise the whole queue is dropped (the rest built on it). A premove onto the
 * last rank promotes to a queen; a king two squares sideways, or onto its own rook, castles.
 * Shared by every board page.
 */
import { read, write } from '@lichess-org/chessground/fen';

/** @typedef {import('@lichess-org/chessground/api').Api} Api */
/** @typedef {import('@lichess-org/chessground/types').Key} Key */
/** @typedef {import('@lichess-org/chessground/types').Pieces} Pieces */
/** @typedef {{ from: Key, to: Key }} Premove */

/** At most this many premoves wait at once; more are ignored. */
export const MAX_PREMOVES = 10;

const FILES = 'abcdefgh';

/** @param {string} file @param {string} rank */
const square = (file, rank) => /** @type {Key} */ (file + rank);

/**
 * A king premove onto its own rook (how Chessground offers castling) as the usual king move:
 * e1→h1 becomes e1→g1, e1→a1 becomes e1→c1. Anything else is unchanged.
 *
 * @param {Pieces} pieces - The board as shown.
 * @param {Premove} move
 * @returns {Premove}
 */
export function castlingMove(pieces, { from, to }) {
  const king = pieces.get(from);
  const target = pieces.get(to);
  if (king?.role !== 'king' || target?.role !== 'rook' || target.color !== king.color) {
    return { from, to };
  }
  return { from, to: square(to[0] > from[0] ? 'g' : 'c', from[1]) };
}

/**
 * Makes one move on a board map, the way it will look: a castling king brings its rook, and a
 * pawn reaching the last rank becomes a queen.
 *
 * @param {Pieces} pieces - Changed in place.
 * @param {Premove} move
 */
export function makeMove(pieces, { from, to }) {
  const piece = pieces.get(from);
  if (!piece) {
    return;
  }
  pieces.delete(from);
  // En passant: a pawn moving sideways onto an empty square takes the pawn beside it.
  const beside = square(to[0], from[1]);
  if (piece.role === 'pawn' && from[0] !== to[0] && !pieces.has(to)) {
    const passed = pieces.get(beside);
    if (passed?.role === 'pawn' && passed.color !== piece.color) {
      pieces.delete(beside);
    }
  }
  const lastRank = piece.color === 'white' ? '8' : '1';
  pieces.set(to, piece.role === 'pawn' && to[1] === lastRank ? { ...piece, role: 'queen' } : piece);
  const step = FILES.indexOf(to[0]) - FILES.indexOf(from[0]);
  if (piece.role === 'king' && Math.abs(step) === 2) {
    const rookFrom = square(step > 0 ? 'h' : 'a', from[1]);
    const rook = pieces.get(rookFrom);
    if (rook) {
      pieces.delete(rookFrom);
      pieces.set(square(step > 0 ? 'f' : 'd', from[1]), rook);
    }
  }
}

/**
 * The squares one move changes, for Chessground's setPieces(), so nothing else animates.
 *
 * @param {Pieces} before
 * @param {Premove} move
 */
function moveDiff(before, move) {
  const after = new Map(before);
  makeMove(after, move);
  /** @type {Map<Key, import('@lichess-org/chessground/types').Piece | undefined>} */
  const diff = new Map();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(key) !== after.get(key)) {
      diff.set(key, after.get(key));
    }
  }
  return diff;
}

/**
 * @param {Pick<Api, 'cancelPremove' | 'setPieces' | 'setAutoShapes' | 'state'>} ground
 */
export function createPremoveQueue(ground) {
  /** @type {Premove[]} */
  let queue = [];

  /** An arrow for each queued move; leaves the board's other arrows (a hint) alone when empty. */
  function drawArrows() {
    if (queue.length > 0) {
      ground.setAutoShapes(
        queue.map(({ from, to }) => ({ orig: from, dest: to, brush: 'paleGrey' })),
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
      const move = castlingMove(ground.state.pieces, { from, to });
      queue.push(move);
      ground.setPieces(moveDiff(ground.state.pieces, move));
      drawArrows();
    },

    /**
     * The board to show: the real position with the queued moves made on it, so a redraw
     * doesn't slide them back and forth.
     *
     * @param {string} realFen
     * @param {Premove[]} [playing] - A move taken by next() that is being played now.
     * @returns {string}
     */
    fen(realFen, playing = []) {
      const moves = [...playing, ...queue];
      if (moves.length === 0) {
        return realFen;
      }
      const pieces = read(realFen);
      for (const move of moves) {
        makeMove(pieces, move);
      }
      return write(pieces);
    },

    /** Draws an arrow for each queued move again, e.g. after the board was redrawn. */
    drawArrows,

    /**
     * Takes the first queued move to play now that it's my turn, if it's legal; otherwise null,
     * and the whole queue is dropped.
     *
     * @param {{ legalMoves(): Map<string, string[]>, isPromotion(from: string, to: string): boolean }} game
     * @returns {{ from: Key, to: Key, promotion: '' | 'q' } | null}
     */
    next(game) {
      const first = queue.shift();
      if (!first) {
        return null;
      }
      const legal = Boolean(game.legalMoves().get(first.from)?.includes(first.to));
      if (!legal) {
        queue = []; // the rest built on this one
      }
      if (queue.length === 0) {
        ground.setAutoShapes([]); // the last arrow goes with the last queued move
      }
      return legal
        ? { ...first, promotion: game.isPromotion(first.from, first.to) ? 'q' : '' }
        : null;
    },

    /** Drops every queued premove and its arrows. Redraw the board to put the pieces back. */
    clear() {
      if (queue.length > 0) {
        queue = [];
        ground.setAutoShapes([]);
      }
    },

    /** How many premoves are waiting. */
    get size() {
      return queue.length;
    },
  };
}
