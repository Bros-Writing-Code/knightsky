import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGame, materialCount, replayMoves } from '../../../engine/index.js';
import { capturedSummary, renderMaterial } from '../material.js';

// The real materialCount, wrapped so a test can count the calls (#195).
vi.mock('../../../engine/index.js', async (importOriginal) => {
  const engine = await importOriginal();
  return { ...engine, materialCount: vi.fn(engine.materialCount) };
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
  it('counts the material of each state once (#195)', () => {
    const states = statesOf(['e2e4', 'd7d5', 'e4d5', 'd8d5']);
    vi.mocked(materialCount).mockClear();
    capturedSummary(states);
    expect(materialCount).toHaveBeenCalledTimes(states.length);
  });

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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Renders into a stand-in element and gives back its two spans. */
  function render(side) {
    vi.stubGlobal('document', {
      createElement: () => {
        const attributes = new Map();
        return {
          className: '',
          textContent: '',
          setAttribute: (name, value) => attributes.set(name, value),
          attributes,
        };
      },
    });
    let children = [];
    renderMaterial({ replaceChildren: (...nodes) => (children = nodes) }, side);
    const [icons, words] = children;
    return { icons, words };
  }

  it('shows the pieces and lead, hidden from screen readers', () => {
    const { icons } = render({ pieces: '♛♟', plus: 7 });
    expect(icons.textContent).toBe('♛♟ +7');
    expect(icons.attributes.get('aria-hidden')).toBe('true');
  });

  it('reads the captured pieces and the lead together, in words (#196)', () => {
    const { words } = render({ pieces: '♛♟', plus: 7 });
    expect(words.className).toBe('visually-hidden');
    expect(words.textContent).toBe('Captured: queen, pawn. Up 7.');
    expect(render({ pieces: '♘♙♙', plus: 0 }).words.textContent).toBe('Captured: knight, 2 pawns.');
  });

  it('shows only the pieces when not ahead', () => {
    expect(render({ pieces: '♞', plus: 0 }).icons.textContent).toBe('♞');
  });
});
