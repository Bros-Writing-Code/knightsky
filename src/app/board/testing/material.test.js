import { describe, expect, it } from 'vitest';
import { createGame, replayMoves } from '../../../engine/index.js';
import { materialSummary, renderMaterial } from '../material.js';

const fromFen = (fen) => createGame(fen);

describe('materialSummary', () => {
  it('is level at the start', () => {
    expect(materialSummary(createGame())).toEqual({
      white: { pieces: '', plus: 0 },
      black: { pieces: '', plus: 0 },
    });
  });

  it('shows the side ahead with its extra pieces and lead', () => {
    // 1. e4 d5 2. exd5: White is a pawn up.
    const state = replayMoves(['e2e4', 'd7d5', 'e4d5']);
    expect(state.ok).toBe(true);
    expect(materialSummary(state.value)).toEqual({
      white: { pieces: '♟', plus: 1 },
      black: { pieces: '', plus: 0 },
    });
  });

  it('lists the most valuable pieces first', () => {
    // White: queen and pawn extra; Black: knight extra. White is up 9 + 1 - 3 = 7.
    const state = fromFen('4k3/8/8/8/8/8/1P6/Q3K2n w - - 0 1');
    expect(materialSummary(state)).toEqual({
      white: { pieces: '♛♟', plus: 7 },
      black: { pieces: '♞', plus: 0 },
    });
  });

  it('stays right after a promotion, where nothing was captured', () => {
    // White promotes a pawn: one pawn fewer, one queen more, so White is 8 up, not "lost a pawn".
    const after = replayMoves(['a7a8q'], '4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(after.ok).toBe(true);
    expect(materialSummary(after.value).white).toEqual({ pieces: '♛', plus: 9 });
  });
});

describe('renderMaterial', () => {
  const element = () => {
    const attributes = new Map();
    return {
      textContent: '',
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: (name) => attributes.delete(name),
      attributes,
    };
  };

  it('shows the pieces and lead for the side ahead', () => {
    const el = element();
    renderMaterial(el, { pieces: '♛♟', plus: 7 });
    expect(el.textContent).toBe('♛♟ +7');
    expect(el.attributes.get('aria-label')).toBe('Up 7 in material');
  });

  it('shows only the pieces when not ahead, and clears an old label', () => {
    const el = element();
    renderMaterial(el, { pieces: '♟', plus: 3 });
    renderMaterial(el, { pieces: '♞', plus: 0 });
    expect(el.textContent).toBe('♞');
    expect(el.attributes.has('aria-label')).toBe(false);
  });
});
