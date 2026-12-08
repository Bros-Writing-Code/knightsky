import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoard } from '../board.js';
import { renderCoordinates } from '../coordinates.js';

const mocks = vi.hoisted(() => ({ config: null, state: { orientation: 'white' } }));
vi.mock('@lichess-org/chessground', () => ({
  Chessground: vi.fn((_element, config) => {
    mocks.config = config;
    mocks.state.orientation = config.orientation ?? 'white';
    return {
      state: mocks.state,
      set: vi.fn((next) => {
        if (next.orientation) {
          mocks.state.orientation = next.orientation;
        }
      }),
      toggleOrientation: vi.fn(() => {
        mocks.state.orientation = mocks.state.orientation === 'white' ? 'black' : 'white';
      }),
    };
  }),
}));
vi.mock('../coordinates.js', () => ({ renderCoordinates: vi.fn() }));

describe('createBoard (#210)', () => {
  const element = /** @type {HTMLElement} */ ({});
  beforeEach(() => vi.clearAllMocks());

  it("turns Chessground's coordinates off and draws the readable ones", () => {
    createBoard(element, { orientation: 'white', coordinates: true });
    expect(mocks.config.coordinates).toBe(false);
    expect(renderCoordinates).toHaveBeenCalledWith(element, 'white');
  });

  it('draws the coordinates again after a flip', () => {
    const ground = createBoard(element);
    vi.mocked(renderCoordinates).mockClear();
    ground.toggleOrientation();
    expect(renderCoordinates).toHaveBeenCalledWith(element, 'black');
  });

  it('draws them again when set() turns the board, and not for other changes', () => {
    const ground = createBoard(element);
    vi.mocked(renderCoordinates).mockClear();
    ground.set({ fen: 'start' });
    expect(renderCoordinates).not.toHaveBeenCalled();
    ground.set({ orientation: 'black' });
    expect(renderCoordinates).toHaveBeenCalledWith(element, 'black');
  });

  it('passes the other options to Chessground unchanged', () => {
    const movable = { free: false };
    createBoard(element, { orientation: 'black', movable });
    expect(mocks.config.movable).toBe(movable);
    expect(renderCoordinates).toHaveBeenCalledWith(element, 'black');
  });
});
