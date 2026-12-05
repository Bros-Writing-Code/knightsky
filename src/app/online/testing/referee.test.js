import { describe, expect, it } from 'vitest';
import { GameStatetoFEN, replayPGN } from '../../../engine/index.js';
import { judgeOpponentRecord } from '../referee.js';

const WHITE = { myColor: 'white', myStatus: 'active' };

/** The agreed position after `pgn`. */
function position(pgn) {
  return { pgn, state: replayPGN(pgn).value };
}

/** A correct opponent (Black) record for `pgn`, with `overrides` applied. */
function record(pgn, overrides = {}) {
  return { pgn, fen: GameStatetoFEN(replayPGN(pgn).value), status: 'active', ...overrides };
}

describe('judgeOpponentRecord', () => {
  it('accepts the next move and returns the new position', () => {
    const verdict = judgeOpponentRecord(position('1. e4'), WHITE, record('1. e4 e5'));
    expect(verdict).toMatchObject({ ok: true, moved: true, position: { pgn: '1. e4 e5' } });
  });

  it.each([
    ['a draw offer on the same moves', '1. e4 e5', record('1. e4 e5', { status: 'drawOffered' })],
    ['a record one move behind mine', '1. e4 e5 2. Nf3', record('1. e4 e5')],
    ['an acceptance before any move', '', record('')],
  ])('accepts %s without a move', (_, accepted, opponent) => {
    expect(judgeOpponentRecord(position(accepted), WHITE, opponent)).toMatchObject({
      ok: true,
      moved: false,
    });
  });

  it('rejects a move on my turn as wrongTurn', () => {
    const verdict = judgeOpponentRecord(position('1. e4 e5'), WHITE, record('1. e4 e5 2. Nf3'));
    expect(verdict).toMatchObject({ ok: false, reason: 'wrongTurn' });
  });

  it.each([
    ['a rewritten move', '1. d4 e5'],
    ['two new moves', '1. e4 e5 2. Nf3 Nc6'],
  ])('rejects %s as badPrev', (_, pgn) => {
    const verdict = judgeOpponentRecord(position('1. e4'), WHITE, record(pgn));
    expect(verdict).toMatchObject({ ok: false, reason: 'badPrev' });
  });

  it('rejects an illegal move as illegalMove', () => {
    const opponent = { ...record('1. e4'), pgn: '1. e4 Ke5' };
    const verdict = judgeOpponentRecord(position('1. e4'), WHITE, opponent);
    expect(verdict).toMatchObject({ ok: false, reason: 'illegalMove' });
  });

  it('rejects a FEN that does not match the PGN as badFEN', () => {
    const opponent = { ...record('1. e4 e5'), fen: record('1. e4 d5').fen };
    const verdict = judgeOpponentRecord(position('1. e4'), WHITE, opponent);
    expect(verdict).toMatchObject({ ok: false, reason: 'badFEN' });
  });

  it('rejects a move after the game ended as badPrev', () => {
    const mated = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#';
    const opponent = { ...record(mated), pgn: `${mated} Ke7` };
    const verdict = judgeOpponentRecord(position(mated), WHITE, opponent);
    expect(verdict).toMatchObject({ ok: false, reason: 'badPrev' });
  });

  describe('end claims', () => {
    const MATED = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#';
    const ended = (termination, result) => ({ status: 'ended', termination, result });

    it('accepts conceding my checkmate, which adds no move', () => {
      const opponent = record(MATED, ended('checkmate', 'loss'));
      expect(judgeOpponentRecord(position(MATED), WHITE, opponent)).toMatchObject({ ok: true });
    });

    it('accepts a resignation', () => {
      const opponent = record('1. e4 e5', ended('resignation', 'loss'));
      expect(judgeOpponentRecord(position('1. e4 e5'), WHITE, opponent)).toMatchObject({
        ok: true,
      });
    });

    it('accepts a draw by agreement only after my offer', () => {
      const opponent = record('1. e4 e5', ended('agreement', 'draw'));
      const offered = { myColor: 'white', myStatus: 'drawOffered' };
      expect(judgeOpponentRecord(position('1. e4 e5'), offered, opponent).ok).toBe(true);
      expect(judgeOpponentRecord(position('1. e4 e5'), WHITE, opponent)).toMatchObject({
        ok: false,
        reason: 'noDrawOffer',
      });
    });

    it.each([
      ['checkmate the board does not show', ended('checkmate', 'win')],
      ['a resignation claimed as a win', ended('resignation', 'win')],
      ['an end without a termination', { status: 'ended', result: 'win' }],
    ])('rejects %s as badTermination', (_, claim) => {
      const verdict = judgeOpponentRecord(position('1. e4 e5'), WHITE, record('1. e4 e5', claim));
      expect(verdict).toMatchObject({ ok: false, reason: 'badTermination' });
    });
  });
});
