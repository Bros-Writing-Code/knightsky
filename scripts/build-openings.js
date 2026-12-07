// @ts-check
/**
 * Builds src/engine/data/openings.json from the lichess opening list (QoL 7 of #95).
 *
 *   git clone --depth 1 https://github.com/lichess-org/chess-openings /tmp/chess-openings
 *   node scripts/build-openings.js /tmp/chess-openings
 *
 * The list is CC0-1.0 (public domain). Each line of a.tsv to e.tsv is "eco<TAB>name<TAB>pgn".
 * Lines are keyed by the position they reach, so transpositions share a name; when two lines
 * reach the same position, the shorter (more basic) one wins.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { replayPGN } from '../src/engine/index.js';
import { positionKey } from '../src/engine/openings.js';
import { pgnMoves } from '../src/engine/pgn.js';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/build-openings.js <path to chess-openings checkout>');
  process.exit(1);
}

/** @type {Record<string, [string, string]>} */
const positions = {};
/** @type {Record<string, number>} */
const plyCounts = {};
let maxPlies = 0;
for (const file of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(join(source, `${file}.tsv`), 'utf8')
    .trim()
    .split('\n')
    .slice(1);
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    const state = replayPGN(pgn);
    const moves = pgnMoves(pgn);
    if (!state.ok || !moves.ok) {
      throw new Error(`${eco} ${name}: ${state.ok ? '' : state.error}`);
    }
    const key = positionKey(state.value);
    const plies = moves.value.length;
    if (!(key in positions) || plies < plyCounts[key]) {
      positions[key] = [eco, name];
      plyCounts[key] = plies;
    }
    maxPlies = Math.max(maxPlies, plies);
  }
}

const out = new URL('../src/engine/data/openings.json', import.meta.url);
writeFileSync(out, `${JSON.stringify({ maxPlies, positions })}\n`);
console.log(`${Object.keys(positions).length} positions, longest line ${maxPlies} plies`);
