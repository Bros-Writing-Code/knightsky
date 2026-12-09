import { describe, expect, it } from 'vitest';
import { START_FEN } from '../../../engine/index.js';
import { parseTypedMove } from '../typedMove.js';

describe('parseTypedMove (#80)', () => {
  it('reads SAN and UCI', () => {
    expect(parseTypedMove(START_FEN, 'e4')).toEqual({ ok: true, from: 'e2', to: 'e4' });
    expect(parseTypedMove(START_FEN, 'Nf3')).toEqual({ ok: true, from: 'g1', to: 'f3' });
    expect(parseTypedMove(START_FEN, ' e2e4 ')).toEqual({ ok: true, from: 'e2', to: 'e4' });
  });

  it('reads castling, also written with zeros', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(parseTypedMove(fen, 'O-O')).toEqual({ ok: true, from: 'e1', to: 'g1' });
    expect(parseTypedMove(fen, '0-0-0')).toEqual({ ok: true, from: 'e1', to: 'c1' });
  });

  it('reads a promotion square, so the picker can ask for the piece', () => {
    const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
    expect(parseTypedMove(fen, 'a7a8')).toEqual({ ok: true, from: 'a7', to: 'a8' });
    expect(parseTypedMove(fen, 'a8=Q')).toEqual({ ok: true, from: 'a7', to: 'a8' });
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
