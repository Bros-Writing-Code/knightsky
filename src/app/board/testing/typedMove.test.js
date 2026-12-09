import { describe, expect, it } from 'vitest';
import { START_FEN } from '../../../engine/index.js';
import { parseTypedMove, typedMoveBlocked } from '../typedMove.js';

describe('parseTypedMove (#80)', () => {
  it('reads SAN and UCI', () => {
    expect(parseTypedMove(START_FEN, 'e4')).toEqual({
      ok: true,
      from: 'e2',
      to: 'e4',
      promotion: '',
    });
    expect(parseTypedMove(START_FEN, 'Nf3')).toEqual({
      ok: true,
      from: 'g1',
      to: 'f3',
      promotion: '',
    });
    expect(parseTypedMove(START_FEN, ' e2e4 ')).toEqual({
      ok: true,
      from: 'e2',
      to: 'e4',
      promotion: '',
    });
  });

  it('reads castling, also written with zeros', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(parseTypedMove(fen, 'O-O')).toEqual({ ok: true, from: 'e1', to: 'g1', promotion: '' });
    expect(parseTypedMove(fen, '0-0-0')).toEqual({ ok: true, from: 'e1', to: 'c1', promotion: '' });
  });

  it('keeps the promotion piece that was typed (#266 review)', () => {
    const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
    expect(parseTypedMove(fen, 'a8=Q')).toEqual({ ok: true, from: 'a7', to: 'a8', promotion: 'q' });
    expect(parseTypedMove(fen, 'a8=N')).toEqual({ ok: true, from: 'a7', to: 'a8', promotion: 'n' });
    expect(parseTypedMove(fen, 'a7a8r')).toEqual({
      ok: true,
      from: 'a7',
      to: 'a8',
      promotion: 'r',
    });
  });

  it('leaves the piece to the picker when none was typed', () => {
    const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
    expect(parseTypedMove(fen, 'a7a8')).toEqual({ ok: true, from: 'a7', to: 'a8', promotion: '' });
    expect(parseTypedMove(fen, 'a8')).toEqual({ ok: true, from: 'a7', to: 'a8', promotion: '' });
  });

  it('says when a move is not legal, or nothing was typed', () => {
    expect(parseTypedMove(START_FEN, 'e5')).toEqual({
      ok: false,
      message: 'e5 is not a legal move here.',
    });
    expect(parseTypedMove(START_FEN, 'e2e5').ok).toBe(false);
    expect(parseTypedMove(START_FEN, 'hello').ok).toBe(false);
    expect(parseTypedMove(START_FEN, '  ').ok).toBe(false);
  });
});

describe('typedMoveBlocked (#266 review)', () => {
  it('lets a move through on my turn, with no game or thinking in the way', () => {
    expect(typedMoveBlocked({ started: true, myTurn: true })).toBe('');
  });

  it('says why a move cannot be played yet, so the typed move is kept', () => {
    expect(typedMoveBlocked({ started: false, myTurn: false })).toBe(
      'Start or choose a game first.',
    );
    expect(typedMoveBlocked({ started: true, thinking: true, myTurn: false })).toBe(
      "Wait for the computer's move.",
    );
    expect(typedMoveBlocked({ started: true, myTurn: false })).toBe('Wait for your turn.');
  });
});
