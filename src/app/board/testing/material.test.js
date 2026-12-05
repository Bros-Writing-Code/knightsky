import { describe, expect, it } from 'vitest';
import { createGame, replayMoves } from '../../../engine/index.js';
import { capturedSummary, materialSummary, renderMaterial } from '../material.js';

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

/** Every state of a game, from the start (or `fen`) through each UCI move. */
function statesOf(ucis, fen) {
  const states = [createGame(fen)];
  for (let i = 1; i <= ucis.length; i++) {
    const result = replayMoves(ucis.slice(0, i), fen);
    expect(result.ok).toBe(true);
    states.push(result.value);
  }
  return states;
}

describe('capturedSummary', () => {
  it('lists captures even when material is level', () => {
    // Each side takes a pawn: 1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4.
    const states = statesOf(['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f3e5', 'f6e4']);
    expect(capturedSummary(states)).toEqual({
      white: { pieces: '♟', plus: 0 },
      black: { pieces: '♙', plus: 0 },
    });
  });

  it('shows a knight for a pawn as +2 for the side that got the knight', () => {
    // 1. e4 e5 2. Nf3 Nc6 3. Nxe5 Nxe5.
    const states = statesOf(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f3e5', 'c6e5']);
    expect(capturedSummary(states)).toEqual({
      white: { pieces: '♟', plus: 0 },
      black: { pieces: '♘', plus: 2 },
    });
  });

  it('adds the lead for the side ahead, most valuable first', () => {
    // 1. e4 d5 2. exd5 Qxd5 3. Nc3 Qxa2 4. Rxa2: White took a pawn and the queen, Black two pawns.
    const states = statesOf(['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a2', 'a1a2']);
    expect(capturedSummary(states)).toEqual({
      white: { pieces: '♛♟', plus: 8 },
      black: { pieces: '♙♙', plus: 0 },
    });
  });

  it('does not count a promotion as a capture', () => {
    const states = statesOf(['a7a8q'], '4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(capturedSummary(states).white).toEqual({ pieces: '', plus: 9 });
    expect(capturedSummary(states).black.pieces).toBe('');
  });

  it('is empty at the start', () => {
    expect(capturedSummary([createGame()]).white).toEqual({ pieces: '', plus: 0 });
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
