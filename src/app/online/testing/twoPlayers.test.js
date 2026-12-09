import { describe, expect, it } from 'vitest';
import { ALICE, BOB, GAME, REJECT, game, uri } from '../../../atproto/testing/fakes.js';
import { GameStatetoFEN } from '../../../engine/index.js';
import { createOnlineGames } from '../onlineGames.js';

const GAME_ID = uri(ALICE, GAME, '3kaaaaaaaaaaa');
const START = Date.parse('2026-12-07T12:00:00.000Z');
/** 1+0: 60 s each, no increment. */
const BULLET = { initialMs: 60000, incrementMs: 0, remainingMs: 60000 };

/**
 * Two real stores, Alice (White) and Bob (Black), joined by a fake network: each write lands on
 * the "server" at once, but reaches the other player only when the test calls deliver(), so the
 * test decides the order in which records cross.
 */
function twoPlayers() {
  const time = { now: START };
  /** How far each player's device clock is ahead of the real time. */
  const skew = { [ALICE]: 0, [BOB]: 0 };
  const server = { [ALICE]: null, [BOB]: null };
  /** The latest reject record each player has written, about the other's record. */
  const rejects = { [ALICE]: null, [BOB]: null };
  const queue = [];
  const players = {};
  let writes = 0;
  const other = (did) => (did === ALICE ? BOB : ALICE);

  const snapshot = (did) => ({
    type: 'opponentUpdated',
    game: {
      gameId: GAME_ID,
      opponentDid: other(did),
      myRecord: server[did],
      opponentRecord: server[other(did)],
    },
    rejection: rejects[other(did)] ?? undefined,
  });

  function writerFor(did) {
    const save = (myRecord, value) => {
      const record = { uri: myRecord.uri, cid: `${did === ALICE ? 'a' : 'b'}-${++writes}`, value };
      server[did] = record;
      queue.push(did);
      return Promise.resolve(record);
    };
    const updateGame = (myRecord, changes) => save(myRecord, { ...myRecord.value, ...changes });
    return {
      createInvite: async () => {
        throw new Error('not used');
      },
      cancelInvite: async () => {},
      postMove: (myRecord, { pgn, state, clock }) =>
        save(myRecord, {
          ...myRecord.value,
          pgn,
          fen: GameStatetoFEN(state),
          status: 'active',
          ...(clock && { clock }),
        }),
      updateGame,
      resign: (myRecord, { pgn, state }) =>
        updateGame(myRecord, {
          pgn,
          fen: GameStatetoFEN(state),
          status: 'ended',
          termination: 'resignation',
          result: 'loss',
        }),
      offerDraw: async () => {
        throw new Error('not used');
      },
      acceptDraw: async () => {
        throw new Error('not used');
      },
      reject: (opponentRecord, reason, message) => {
        const record = {
          uri: uri(did, REJECT, `3kr${++writes}`),
          cid: `r-${writes}`,
          value: { subject: { uri: opponentRecord.uri, cid: opponentRecord.cid }, reason, message },
        };
        rejects[did] = record;
        queue.push(did);
        return Promise.resolve(record);
      },
    };
  }

  for (const did of [ALICE, BOB]) {
    let report;
    const errors = [];
    const store = createOnlineGames({
      myDid: did,
      writer: writerFor(did),
      watch: (options) => {
        report = options;
        return { add() {}, stop() {} };
      },
      onChange() {},
      onError: (_id, error) => errors.push(error),
      now: () => time.now + skew[did],
    });
    players[did] = { store, errors, receive: () => report.onChange(GAME_ID, snapshot(did)) };
  }

  server[ALICE] = {
    uri: GAME_ID,
    cid: 'a-0',
    value: game({ opponent: BOB, color: 'white', clock: BULLET }),
  };
  server[BOB] = {
    uri: uri(BOB, GAME, '3kbbbbbbbbbbb'),
    cid: 'b-0',
    value: game({ opponent: ALICE, color: 'black', clock: BULLET }),
  };
  players[ALICE].receive();
  players[BOB].receive();

  /** Delivers every queued write to both players, oldest first, until nothing is left. */
  async function deliver() {
    for (let i = 0; i < 50 && queue.length; i++) {
      queue.shift();
      players[ALICE].receive();
      players[BOB].receive();
      await Promise.resolve();
    }
  }

  /** What each page's tick does (#178): claim once a clock has run out. */
  const claimed = new Set();
  async function tick() {
    for (const did of [ALICE, BOB]) {
      const { store } = players[did];
      const view = store.get(GAME_ID);
      const inPlay = view.phase === 'myTurn' || view.phase === 'theirTurn';
      if (inPlay && !claimed.has(did) && store.clock(GAME_ID)?.flagged) {
        claimed.add(did);
        await store.claimTimeout(GAME_ID);
      }
    }
  }

  return { time, skew, server, rejects, alice: players[ALICE], bob: players[BOB], deliver, tick };
}

const outcomeOf = (player) => player.store.get(GAME_ID).outcome;

describe('two players on the clock (#178)', () => {
  it('ends the game for both when Alice runs out on her turn', async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();

    net.time.now = START + 1000 + 62000; // Alice's 60 s, plus the 2 s tolerance
    await net.tick();
    await net.deliver();

    expect(outcomeOf(net.alice)).toEqual({ termination: 'timeout', result: 'loss' });
    expect(outcomeOf(net.bob)).toEqual({ termination: 'timeout', result: 'win' });
  });

  it('after a rejected move, Alice still runs out on her turn and loses', async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();

    // Bob rejects Alice's move: her device's clock jumps 5 s ahead as she makes it, so its
    // movedAt is in Bob's future.
    net.time.now = START + 30000;
    net.skew[ALICE] = 5000;
    await net.alice.store.move(GAME_ID, 'g1f3');
    net.skew[ALICE] = 0;
    await net.deliver();
    expect(net.alice.store.get(GAME_ID)).toMatchObject({ phase: 'myTurn', rejection: {} });

    // Her clock keeps running from Bob's move: 31 s used, 29 s left.
    expect(net.alice.store.clock(GAME_ID)).toMatchObject({ white: 31000, running: 'white' });
    expect(net.bob.store.clock(GAME_ID)).toMatchObject({ white: 31000, running: 'white' });

    net.time.now = START + 1000 + 62000;
    await net.tick();
    await net.deliver();

    expect(outcomeOf(net.alice)).toEqual({ termination: 'timeout', result: 'loss' });
    expect(outcomeOf(net.bob)).toEqual({ termination: 'timeout', result: 'win' });
  });

  it('after a rejected move, Alice can move again and her clock adds up', async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();
    net.time.now = START + 30000;
    net.skew[ALICE] = 5000;
    await net.alice.store.move(GAME_ID, 'g1f3');
    net.skew[ALICE] = 0;
    await net.deliver();

    net.time.now = START + 40000;
    await net.alice.store.move(GAME_ID, 'g1f3');
    await net.deliver();

    expect(net.alice.store.get(GAME_ID)).toMatchObject({ phase: 'theirTurn', rejection: null });
    expect(net.bob.store.get(GAME_ID)).toMatchObject({ phase: 'myTurn', refused: null });
    // 39 s used since Bob's move.
    expect(net.bob.store.clock(GAME_ID)).toMatchObject({ white: 21000, running: 'black' });
  });

  it("when Bob's claim reaches Alice a moment early, she rejects it, then concedes", async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();

    // Alice's device clock is 1 s behind, so Bob's claim comes before her time is up for her.
    net.skew[ALICE] = -1000;
    net.time.now = START + 63000;
    await net.tick();
    await net.deliver();
    expect(net.rejects[ALICE]?.value.reason).toBe('badClock');

    net.time.now = START + 64500;
    await net.tick();
    await net.deliver();

    expect(outcomeOf(net.alice)).toEqual({ termination: 'timeout', result: 'loss' });
    expect(outcomeOf(net.bob)).toEqual({ termination: 'timeout', result: 'win' });
  });

  it('shows the side that ran out at 0:00 once the game has ended on time', async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();
    net.time.now = START + 63000;
    await net.tick();
    await net.deliver();

    const stopped = { white: 0, black: 59000, running: null, flagged: null };
    expect(net.alice.store.clock(GAME_ID)).toEqual(stopped);
    expect(net.bob.store.clock(GAME_ID)).toEqual(stopped);
  });

  it('switches the clocks as soon as I move, not once the move is saved', async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();

    net.time.now = START + 11000;
    const saving = net.alice.store.move(GAME_ID, 'g1f3');
    expect(net.alice.store.get(GAME_ID).phase).toBe('sending');
    net.time.now = START + 12000;
    expect(net.alice.store.clock(GAME_ID)).toMatchObject({
      white: 50000,
      black: 58000,
      running: 'black',
    });
    await saving;
  });

  it("Bob can't move at 0:00 in the tolerance, so he loses on time (premove race)", async () => {
    const net = twoPlayers();
    await net.alice.store.move(GAME_ID, 'e2e4');
    await net.deliver();
    net.time.now = START + 1000;
    await net.bob.store.move(GAME_ID, 'e7e5');
    await net.deliver();
    net.time.now = START + 2000;
    await net.alice.store.move(GAME_ID, 'g1f3');
    await net.deliver();

    // Bob's 59 s ran out at 61 s. A move (or premove) of his a second later would cross Alice's
    // claim at 63 s, so it is refused.
    net.time.now = START + 62000;
    expect(await net.bob.store.move(GAME_ID, 'd7d6')).toEqual({
      ok: false,
      error: 'You ran out of time',
    });
    net.time.now = START + 63000;
    await net.tick();
    await net.deliver();

    expect(outcomeOf(net.alice)).toEqual({ termination: 'timeout', result: 'win' });
    expect(outcomeOf(net.bob)).toEqual({ termination: 'timeout', result: 'loss' });
    expect(net.rejects[ALICE]).toBeNull();
    expect(net.rejects[BOB]).toBeNull();
  });
});
