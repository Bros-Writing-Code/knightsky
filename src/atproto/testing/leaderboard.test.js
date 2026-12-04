import { describe, expect, it } from 'vitest';
import { readFinishedGames } from '../leaderboard.js';
import { ALICE, BOB, GAME, game, uri } from './fakes.js';

/**
 * A fake reader whose listRecords yields `records` for `did`, and counts how many it handed out.
 *
 * @param {Record<string, any[]>} recordsByDid
 */
function fakeReader(recordsByDid) {
  const counts = { yielded: 0 };
  return {
    counts,
    async *listRecords(/** @type {string} */ did, /** @type {string} */ collection) {
      expect(collection).toBe(GAME);
      for (const record of recordsByDid[did] ?? []) {
        counts.yielded += 1;
        yield record;
      }
    },
  };
}

/** A record in Alice's repo with `value` changes. */
const aliceGame = (/** @type {string} */ rkey, /** @type {object} */ changes) => ({
  uri: uri(ALICE, GAME, rkey),
  cid: 'bafy',
  value: game(changes),
});
const ended = { status: 'ended', termination: 'checkmate', result: 'win' };

describe('readFinishedGames (#70)', () => {
  it('keeps only finished games with a termination and a result', async () => {
    const won = aliceGame('3kaaaaaaaaaa2', ended);
    const reader = fakeReader({
      [ALICE]: [
        won,
        aliceGame('3kaaaaaaaaab2', { status: 'active' }),
        aliceGame('3kaaaaaaaaac2', { status: 'drawOffered' }),
        aliceGame('3kaaaaaaaaad2', { status: 'ended', result: 'win' }), // no termination
        aliceGame('3kaaaaaaaaae2', { status: 'ended', termination: 'checkmate' }), // no result
        aliceGame('3kaaaaaaaaaf2', { ...ended, result: 'victory' }),
      ],
    });
    expect(await readFinishedGames(reader, ALICE)).toEqual([won]);
  });

  it('skips games against an invalid opponent or against yourself', async () => {
    const reader = fakeReader({
      [ALICE]: [
        aliceGame('3kaaaaaaaaaa2', { ...ended, opponent: 'bob' }),
        aliceGame('3kaaaaaaaaab2', { ...ended, opponent: ALICE }),
        null,
      ],
    });
    expect(await readFinishedGames(reader, ALICE)).toEqual([]);
  });

  it('reads at most maxGames records', async () => {
    const records = ['a', 'b', 'c', 'd'].map((x) => aliceGame(`3kaaaaaaaaa${x}2`, ended));
    const reader = fakeReader({ [ALICE]: records });
    expect(await readFinishedGames(reader, ALICE, { maxGames: 2 })).toEqual(records.slice(0, 2));
    expect(reader.counts.yielded).toBe(3); // the third is read only to learn the cap was hit
  });

  it('returns no games for a repo with none', async () => {
    expect(await readFinishedGames(fakeReader({}), BOB)).toEqual([]);
  });
});
