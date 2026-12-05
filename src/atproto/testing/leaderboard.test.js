import { describe, expect, it } from 'vitest';
import {
  PROVISIONAL_GAMES,
  START_RATING,
  confirmGames,
  rateGames,
  readFinishedGames,
} from '../leaderboard.js';
import { ALICE, BOB, CAROL, GAME, game, uri } from './fakes.js';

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

describe('confirmGames (#70)', () => {
  /**
   * One game's two records: Alice challenges Bob as `color`, Bob accepts. `aliceResult` is from
   * Alice's side; Bob's record claims the opposite unless `bobChanges` says otherwise.
   */
  function pair(
    rkey,
    { aliceColor = 'white', aliceResult = 'win', termination = 'checkmate', bobChanges = {} } = {},
  ) {
    const opposite = { win: 'loss', loss: 'win', draw: 'draw' };
    const challenger = {
      uri: uri(ALICE, GAME, rkey),
      cid: 'bafyA',
      value: game({
        opponent: BOB,
        color: aliceColor,
        status: 'ended',
        termination,
        result: aliceResult,
      }),
    };
    const accepted = {
      uri: uri(BOB, GAME, `${rkey.slice(0, -1)}3`),
      cid: 'bafyB',
      value: game({
        opponent: ALICE,
        color: aliceColor === 'white' ? 'black' : 'white',
        status: 'ended',
        termination,
        result: opposite[aliceResult],
        challenge: { uri: challenger.uri, cid: challenger.cid },
        ...bobChanges,
      }),
    };
    return [challenger, accepted];
  }

  it('confirms a game both records agree on', () => {
    expect(confirmGames(pair('3kaaaaaaaaaa2'))).toEqual([
      {
        uri: uri(ALICE, GAME, '3kaaaaaaaaaa2'),
        startedAt: '3kaaaaaaaaaa2',
        white: ALICE,
        black: BOB,
        winner: 'white',
        termination: 'checkmate',
      },
    ]);
  });

  it('works out colors and draws from either side', () => {
    const [game] = confirmGames(
      pair('3kaaaaaaaaaa2', { aliceColor: 'black', aliceResult: 'loss' }),
    );
    expect(game).toMatchObject({ white: BOB, black: ALICE, winner: 'white' });
    const [draw] = confirmGames(
      pair('3kaaaaaaaaaa2', { aliceResult: 'draw', termination: 'agreement' }),
    );
    expect(draw).toMatchObject({ winner: null, termination: 'agreement' });
  });

  it('ignores a game claimed by only one record', () => {
    const [challenger, accepted] = pair('3kaaaaaaaaaa2');
    expect(confirmGames([challenger])).toEqual([]);
    expect(confirmGames([accepted])).toEqual([]);
  });

  it('ignores records that disagree', () => {
    const disagreements = [
      { result: 'win' }, // both claim the win
      { result: 'draw' },
      { termination: 'resignation' },
      { color: 'white' }, // both say white
      { opponent: CAROL }, // Bob's record names someone else
    ];
    for (const bobChanges of disagreements) {
      expect(
        confirmGames(pair('3kaaaaaaaaaa2', { bobChanges })),
        JSON.stringify(bobChanges),
      ).toEqual([]);
    }
  });

  it('ignores an acceptance pointing at a record from a third repo', () => {
    const [challenger, accepted] = pair('3kaaaaaaaaaa2');
    const impostor = { ...challenger, uri: uri(CAROL, GAME, '3kaaaaaaaaaa2') };
    const forged = { ...accepted, value: { ...accepted.value, challenge: { uri: impostor.uri } } };
    expect(confirmGames([impostor, forged])).toEqual([]);
  });

  it('counts each game once and returns them oldest first', () => {
    const newer = pair('3kbbbbbbbbbb2');
    const older = pair('3kaaaaaaaaaa2');
    const games = confirmGames([...newer, ...older, ...older]);
    expect(games.map((game) => game.startedAt)).toEqual(['3kaaaaaaaaaa2', '3kbbbbbbbbbb2']);
  });
});

describe('rateGames (#70)', () => {
  let n = 0;
  /** A confirmed game; `winner` is 'white', 'black' or null for a draw. */
  const played = (white, black, winner) => {
    n += 1;
    return { uri: `at://x/${n}`, startedAt: String(n), white, black, winner, termination: 'x' };
  };

  it('moves ratings by 16 after one game between equal players', () => {
    const ratings = rateGames([played(ALICE, BOB, 'white')]);
    expect(ratings.get(ALICE)).toEqual({
      rating: START_RATING + 16,
      wins: 1,
      losses: 0,
      draws: 0,
      games: 1,
      provisional: true,
    });
    expect(ratings.get(BOB)).toMatchObject({ rating: START_RATING - 16, losses: 1 });
  });

  it('leaves equal players unchanged after a draw', () => {
    const ratings = rateGames([played(ALICE, BOB, null)]);
    expect(ratings.get(ALICE)).toMatchObject({ rating: START_RATING, draws: 1 });
    expect(ratings.get(BOB)).toMatchObject({ rating: START_RATING, draws: 1 });
  });

  it('gives more for beating a stronger player than a weaker one', () => {
    // Alice wins twice against Bob first, so she is stronger. Then Carol beats Alice, and,
    // separately, Carol beats Bob from the same starting rating.
    const beatStrong = rateGames([
      played(ALICE, BOB, 'white'),
      played(ALICE, BOB, 'white'),
      played(CAROL, ALICE, 'white'),
    ]).get(CAROL);
    const beatWeak = rateGames([
      played(ALICE, BOB, 'white'),
      played(ALICE, BOB, 'white'),
      played(CAROL, BOB, 'white'),
    ]).get(CAROL);
    expect(beatStrong?.rating).toBeGreaterThan(/** @type {number} */ (beatWeak?.rating));
  });

  it('replays games oldest first, so order matters', () => {
    const a = rateGames([played(ALICE, BOB, 'white'), played(BOB, CAROL, 'white')]);
    const b = rateGames([played(BOB, CAROL, 'white'), played(ALICE, BOB, 'white')]);
    expect(a.get(CAROL)?.rating).not.toBe(b.get(CAROL)?.rating);
  });

  it('keeps the total of all ratings the same (points move, none are made)', () => {
    const ratings = rateGames([
      played(ALICE, BOB, 'white'),
      played(BOB, CAROL, null),
      played(CAROL, ALICE, 'black'),
    ]);
    const total = [...ratings.values()].reduce((sum, { rating }) => sum + rating, 0);
    expect(Math.abs(total - 3 * START_RATING)).toBeLessThanOrEqual(1); // rounding only
  });

  it('stops marking a rating provisional after enough games', () => {
    const games = Array.from({ length: PROVISIONAL_GAMES }, () => played(ALICE, BOB, null));
    expect(rateGames(games.slice(1)).get(ALICE)?.provisional).toBe(true);
    expect(rateGames(games).get(ALICE)?.provisional).toBe(false);
  });

  it('returns nothing for no games', () => {
    expect(rateGames([]).size).toBe(0);
  });
});
