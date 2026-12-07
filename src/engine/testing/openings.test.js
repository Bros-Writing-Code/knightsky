import { describe, expect, it } from 'vitest';
import book from '../data/openings.json';
import { createGame } from '../game.js';
import { detectOpening, loadOpeningBook, openingAfterMoves, positionKey } from '../openings.js';

describe('detectOpening', () => {
  it('names well-known openings', () => {
    expect(detectOpening('1. e4 e5 2. Nf3 Nc6 3. Bc4', book)).toEqual({
      eco: 'C50',
      name: 'Italian Game',
    });
    expect(detectOpening('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6', book)).toEqual({
      eco: 'B90',
      name: 'Sicilian Defense: Najdorf Variation',
    });
    expect(detectOpening('1. d4 d5 2. c4 e6', book)?.name).toBe("Queen's Gambit Declined");
  });

  it('gives transpositions the same name', () => {
    const direct = detectOpening('1. d4 Nf6 2. c4 e6 3. Nc3 Bb4', book);
    const transposed = detectOpening('1. c4 e6 2. Nc3 Nf6 3. d4 Bb4', book);
    expect(direct?.name).toMatch(/^Nimzo-Indian Defense/);
    expect(transposed).toEqual(direct);
  });

  it('keeps the last known opening once the game leaves book', () => {
    const inBook = detectOpening('1. e4 e5 2. Nf3 Nc6 3. Bc4', book);
    expect(detectOpening('1. e4 e5 2. Nf3 Nc6 3. Bc4 Rb8 4. Ke2 Ra8', book)).toEqual(inBook);
  });

  it('returns null before any book position and for an invalid PGN', () => {
    expect(detectOpening('', book)).toBeNull();
    expect(detectOpening('1. e4 e4', book)).toBeNull();
  });
});

describe('openingAfterMoves', () => {
  it('works on UCI moves the same way', () => {
    expect(openingAfterMoves(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'], book)).toEqual({
      eco: 'C50',
      name: 'Italian Game',
    });
    expect(openingAfterMoves(['e2e4', 'e7e5', 'e1e3'], book)?.eco).toBe('C20');
  });
});

describe('positionKey', () => {
  it('leaves out the move counters and en-passant square', () => {
    expect(positionKey(createGame())).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');
  });
});

describe('loadOpeningBook', () => {
  it('loads the same book lazily', async () => {
    const loaded = await loadOpeningBook();
    expect(loaded.maxPlies).toBe(book.maxPlies);
    expect(Object.keys(loaded.positions).length).toBeGreaterThan(3000);
  });
});
