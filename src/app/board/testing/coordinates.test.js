import { describe, expect, it } from 'vitest';
import { coordinateLabels } from '../coordinates.js';

const pick = (labels, kind) =>
  labels
    .filter((l) => l.kind === kind)
    .map(({ text, column, row, onLight }) => [text, column, row, onLight]);

describe('coordinateLabels', () => {
  it('puts ranks down the left edge and files along the bottom, White at the bottom', () => {
    const labels = coordinateLabels('white');
    expect(labels).toHaveLength(16);
    const ranks = pick(labels, 'rank');
    expect(ranks[0]).toEqual(['8', 0, 0, true]); // a8 is light
    expect(ranks[7]).toEqual(['1', 0, 7, false]); // a1 is dark
    const files = pick(labels, 'file');
    expect(files[0]).toEqual(['a', 0, 7, false]); // a1
    expect(files[7]).toEqual(['h', 7, 7, true]); // h1 is light
  });

  it('flips with the board when Black is at the bottom', () => {
    const labels = coordinateLabels('black');
    const ranks = pick(labels, 'rank');
    expect(ranks[0]).toEqual(['1', 0, 0, true]); // h1, top left, is light
    expect(ranks[7]).toEqual(['8', 0, 7, false]); // h8 is dark
    const files = pick(labels, 'file');
    expect(files.map(([text]) => text).join('')).toBe('hgfedcba');
    expect(files[0]).toEqual(['h', 0, 7, false]); // h8
  });

  it('alternates colours along each edge, like the squares', () => {
    for (const orientation of ['white', 'black']) {
      const shades = coordinateLabels(orientation).map((l) => l.onLight);
      for (let i = 1; i < 8; i += 1) {
        expect(shades[i]).not.toBe(shades[i - 1]);
        expect(shades[8 + i]).not.toBe(shades[8 + i - 1]);
      }
    }
  });
});
