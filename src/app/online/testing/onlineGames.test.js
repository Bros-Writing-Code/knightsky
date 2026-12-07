import { describe, expect, it, vi } from 'vitest';
import { ALICE, BOB, CAROL, GAME, game, uri } from '../../../atproto/testing/fakes.js';
import { GameStatetoFEN, replayPGN } from '../../../engine/index.js';
import { createOnlineGames } from '../onlineGames.js';

const MY_URI = uri(ALICE, GAME, '3kaaaaaaaaaaa');
const BOB_URI = uri(BOB, GAME, '3kbbbbbbbbbbb');

/** A record version; the FEN follows the PGN unless overridden. */
function version(recordUri, cid, overrides = {}) {
  const pgn = overrides.pgn ?? '';
  const fen = GameStatetoFEN(replayPGN(pgn).value);
  return { uri: recordUri, cid, value: game({ fen, ...overrides }) };
}

const myInvite = (cid = 'mine-0', overrides = {}) => version(MY_URI, cid, overrides);
const bobRecord = (cid, overrides = {}) =>
  version(BOB_URI, cid, { opponent: ALICE, color: 'black', ...overrides });

/** A store driven by a fake watchGames and a writer that fulfils the records.js contract. */
function setup() {
  let report;
  const watcher = { add: vi.fn(), stop: vi.fn() };
  const watch = vi.fn((options) => {
    report = options;
    return watcher;
  });
  let writes = 0;
  const writer = {
    postMove: vi.fn(async (myRecord, { pgn, state }) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: { ...myRecord.value, pgn, fen: GameStatetoFEN(state), status: 'active' },
    })),
    updateGame: vi.fn(async (myRecord, changes) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: { ...myRecord.value, ...changes },
    })),
    offerDraw: vi.fn(async (myRecord, { pgn, state }) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: { ...myRecord.value, pgn, fen: GameStatetoFEN(state), status: 'drawOffered' },
    })),
    acceptDraw: vi.fn(async (myRecord, { pgn, state }) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: {
        ...myRecord.value,
        pgn,
        fen: GameStatetoFEN(state),
        status: 'ended',
        termination: 'agreement',
        result: 'draw',
      },
    })),
    reject: vi.fn(async () => ({ uri: uri(ALICE, 'app.knightsky.reject', '3kr'), cid: 'r' })),
  };
  const onChange = vi.fn();
  const onError = vi.fn();
  const games = createOnlineGames({ myDid: ALICE, writer, watch, onChange, onError });
  /** Reports a watchGames change for my one game. */
  const change = (type, myRecord, opponentRecord, rejection) =>
    report.onChange(MY_URI, {
      type,
      game: { gameId: MY_URI, opponentDid: BOB, myRecord, opponentRecord },
      rejection,
    });
  return { games, writer, watcher, onChange, onError, change, report };
}

/** A started game: my invitation as White, accepted by Bob. */
function accepted() {
  const ctx = setup();
  ctx.change('added', myInvite(), null);
  ctx.change('opponentUpdated', myInvite(), bobRecord('bob-0'));
  return ctx;
}

describe('createOnlineGames', () => {
  it('waits for the acceptance, then lets White move', () => {
    const { games, change } = setup();
    change('added', myInvite(), null);
    expect(games.get(MY_URI)).toMatchObject({ phase: 'waiting', myColor: 'white', pgn: '' });

    change('opponentUpdated', myInvite(), bobRecord('bob-0'));
    expect(games.get(MY_URI).phase).toBe('myTurn');
  });

  it('shows my move at once, writes it, and ignores its echo', async () => {
    const { games, writer, change } = accepted();
    const writing = games.move(MY_URI, 'e2e4');
    expect(games.get(MY_URI)).toMatchObject({ phase: 'sending', pgn: '1. e4' });

    await writing;
    expect(writer.postMove).toHaveBeenCalledWith(
      expect.objectContaining({ cid: 'mine-0' }),
      expect.objectContaining({ pgn: '1. e4' }),
    );
    change('myRecordUpdated', myInvite('mine-1', { pgn: '1. e4' }), bobRecord('bob-0'));
    expect(games.get(MY_URI)).toMatchObject({ phase: 'theirTurn', pgn: '1. e4' });
  });

  it('accepts the reply even before my move echoes, and writes from my latest CID', async () => {
    const { games, writer, change, onChange } = accepted();
    await games.move(MY_URI, 'e2e4');
    change('opponentUpdated', myInvite(), bobRecord('bob-1', { pgn: '1. e4 e5' }));
    expect(onChange).toHaveBeenLastCalledWith(MY_URI, 'moved');
    expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', pgn: '1. e4 e5' });

    await games.move(MY_URI, 'g1f3');
    expect(writer.postMove).toHaveBeenLastCalledWith(
      expect.objectContaining({ cid: 'mine-1' }),
      expect.objectContaining({ pgn: '1. e4 e5 2. Nf3' }),
    );
  });

  it('rejects a bad opponent version once and keeps the agreed position', async () => {
    const { games, writer, change } = accepted();
    await games.move(MY_URI, 'e2e4');
    const cheat = bobRecord('bob-1', { pgn: '1. e4 e5 2. Nf3' });
    change('opponentUpdated', myInvite(), cheat);
    change('opponentUpdated', myInvite(), cheat);

    expect(writer.reject).toHaveBeenCalledTimes(1);
    expect(writer.reject).toHaveBeenCalledWith(cheat, 'badPrev', expect.any(String));
    expect(games.get(MY_URI)).toMatchObject({
      pgn: '1. e4',
      phase: 'theirTurn',
      refused: 'badPrev',
    });
  });

  it('takes my move back when the opponent rejects it', async () => {
    const { games, change } = accepted();
    await games.move(MY_URI, 'e2e4');
    const mine = myInvite('mine-1', { pgn: '1. e4' });
    const subject = { uri: mine.uri, cid: mine.cid };
    change('rejected', mine, bobRecord('bob-0'), {
      uri: uri(BOB, 'app.knightsky.reject', '3kr'),
      cid: 'r',
      value: { subject, reason: 'illegalMove' },
    });

    expect(games.get(MY_URI)).toMatchObject({
      phase: 'myTurn',
      pgn: '',
      rejection: { reason: 'illegalMove' },
    });
  });

  it('takes my move back when the write fails', async () => {
    const { games, writer } = accepted();
    writer.postMove.mockRejectedValueOnce(
      Object.assign(new Error('offline'), { code: 'NetworkError' }),
    );
    await expect(games.move(MY_URI, 'e2e4')).resolves.toEqual({ ok: false, error: 'offline' });
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'myTurn',
      pgn: '',
      error: { code: 'NetworkError' },
    });
  });

  it('refuses moves when it is not my turn', async () => {
    const { games, writer } = setup();
    await expect(games.move(MY_URI, 'e2e4')).resolves.toMatchObject({ ok: false });
    expect(writer.postMove).not.toHaveBeenCalled();
  });

  it('adopts my move from another tab', () => {
    const { games, change } = accepted();
    change('myRecordUpdated', myInvite('other-tab', { pgn: '1. d4' }), bobRecord('bob-0'));
    expect(games.get(MY_URI)).toMatchObject({ pgn: '1. d4', phase: 'theirTurn' });
  });

  it('reports a record that names another player without rejecting it', () => {
    const { games, writer, change, onError } = setup();
    change('opponentUpdated', myInvite(), bobRecord('bob-0', { opponent: CAROL }));
    expect(onError).toHaveBeenCalledWith(
      MY_URI,
      expect.objectContaining({ code: 'InvalidRecord' }),
    );
    expect(writer.reject).not.toHaveBeenCalled();
    expect(games.get(MY_URI).phase).toBe('waiting');
  });

  it('shows the result when the opponent resigns, and records it in my record', () => {
    const { games, writer, change } = accepted();
    change(
      'opponentUpdated',
      myInvite(),
      bobRecord('bob-1', {
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      }),
    );
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'ended',
      outcome: { termination: 'resignation', result: 'win' },
    });
    expect(writer.updateGame).toHaveBeenCalledWith(
      expect.objectContaining({ cid: 'mine-0' }),
      expect.objectContaining({ status: 'ended', termination: 'resignation', result: 'win' }),
    );
  });

  it('records my loss in my record when the opponent checkmates me', () => {
    const { games, writer, change } = setup();
    change(
      'added',
      myInvite('mine-1', { pgn: '1. f3 e5 2. g4' }),
      bobRecord('bob-1', {
        pgn: '1. f3 e5 2. g4 Qh4#',
        status: 'ended',
        termination: 'checkmate',
        result: 'win',
      }),
    );
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'ended',
      outcome: { termination: 'checkmate', result: 'loss' },
    });
    expect(writer.postMove).toHaveBeenCalledWith(
      expect.objectContaining({ cid: 'mine-1' }),
      expect.objectContaining({ pgn: '1. f3 e5 2. g4 Qh4#' }),
    );
  });

  it('does not write the end again when my record already has it', () => {
    const { writer, change } = setup();
    change(
      'added',
      myInvite('mine-1', { status: 'ended', termination: 'resignation', result: 'win' }),
      bobRecord('bob-1', { status: 'ended', termination: 'resignation', result: 'loss' }),
    );
    expect(writer.updateGame).not.toHaveBeenCalled();
  });

  it('does not reject a record one move behind mine, as after a reload while waiting', () => {
    const { games, writer, change } = setup();
    // Bob's draw offer was made before my move, which declined it.
    change(
      'added',
      myInvite('mine-1', { pgn: '1. e4' }),
      bobRecord('bob-0', { status: 'drawOffered' }),
    );
    expect(writer.reject).not.toHaveBeenCalled();
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'theirTurn',
      pgn: '1. e4',
      drawOffered: false,
    });
  });

  it('accepts the reply to the move I played after my first one was rejected', async () => {
    const { games, writer, change, onChange } = accepted();
    await games.move(MY_URI, 'e2e4');
    const mine = myInvite('mine-1', { pgn: '1. e4' });
    change('rejected', mine, bobRecord('bob-0'), {
      uri: uri(BOB, 'app.knightsky.reject', '3kr'),
      cid: 'r',
      value: { subject: { uri: mine.uri, cid: mine.cid }, reason: 'illegalMove' },
    });
    await games.move(MY_URI, 'd2d4');
    change('opponentUpdated', mine, bobRecord('bob-1', { pgn: '1. d4 d5' }));

    expect(writer.reject).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(MY_URI, 'moved');
    expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', pgn: '1. d4 d5' });
  });

  it('shows a draw offer until I decline it by moving', async () => {
    const { games, change } = accepted();
    await games.move(MY_URI, 'e2e4');
    change(
      'opponentUpdated',
      myInvite(),
      bobRecord('bob-1', { pgn: '1. e4 e5', status: 'drawOffered' }),
    );
    expect(games.get(MY_URI).drawOffered).toBe(true);

    await games.move(MY_URI, 'g1f3');
    expect(games.get(MY_URI).drawOffered).toBe(false);
  });

  it('sends an invite and watches the new game', async () => {
    const { games, writer, watcher } = setup();
    const clock = { initialMs: 300000, incrementMs: 2000 };
    writer.createInvite = vi.fn(async () => ({ uri: MY_URI, cid: 'mine-0', link: 'link' }));

    const result = await games.sendInvite(BOB, 'black', clock);
    expect(writer.createInvite).toHaveBeenCalledWith({ opponent: BOB, color: 'black', clock });
    expect(watcher.add).toHaveBeenCalledWith(MY_URI);
    expect(result).toEqual({ ok: true, gameId: MY_URI, link: 'link' });
  });

  it('reports a failed invite and watches nothing', async () => {
    const { games, writer, watcher } = setup();
    writer.createInvite = vi.fn(async () => {
      throw Object.assign(new Error('a game needs two different players'), {
        code: 'InvalidRecord',
      });
    });

    const result = await games.sendInvite(ALICE, 'white');
    expect(result).toEqual({ ok: false, error: 'a game needs two different players' });
    expect(watcher.add).not.toHaveBeenCalled();
  });

  it('offers a draw with the agreed game, and only while the game goes on', async () => {
    const { games, writer, change } = setup();
    change('added', myInvite(), null);
    expect(await games.offerDraw(MY_URI)).toEqual({
      ok: false,
      error: 'The game is not going on',
    });
    change('opponentUpdated', myInvite(), bobRecord('bob-0'));
    await games.move(MY_URI, 'e2e4');
    change(
      'opponentUpdated',
      myInvite('mine-1', { pgn: '1. e4' }),
      bobRecord('bob-1', { pgn: '1. e4 e5' }),
    );

    expect(await games.offerDraw(MY_URI)).toEqual({ ok: true });
    expect(writer.offerDraw).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pgn: '1. e4 e5' }),
    );
  });

  it('starts no second write while a draw offer is being saved, and offers only once', async () => {
    const { games, writer } = accepted();
    let finish;
    writer.offerDraw.mockImplementationOnce(
      (myRecord) =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              ...myRecord,
              cid: 'mine-offer',
              value: { ...myRecord.value, status: 'drawOffered' },
            });
        }),
    );
    const offering = games.offerDraw(MY_URI);
    expect(games.get(MY_URI).phase).toBe('sending');
    expect(await games.move(MY_URI, 'e2e4')).toEqual({ ok: false, error: 'It is not your move' });
    expect(await games.offerDraw(MY_URI)).toEqual({
      ok: false,
      error: 'Still saving the last change',
    });
    finish();
    expect(await offering).toEqual({ ok: true });

    // My offer stands for this position, so offering again writes nothing.
    expect(await games.offerDraw(MY_URI)).toEqual({ ok: true });
    expect(writer.offerDraw).toHaveBeenCalledTimes(1);
  });

  it('accepts a standing draw offer, which ends the game as a draw', async () => {
    const { games, writer, change } = accepted();
    expect(await games.acceptDraw(MY_URI)).toEqual({
      ok: false,
      error: 'There is no draw offer to accept',
    });
    await games.move(MY_URI, 'e2e4');
    change(
      'opponentUpdated',
      myInvite('mine-1', { pgn: '1. e4' }),
      bobRecord('bob-1', { pgn: '1. e4 e5', status: 'drawOffered' }),
    );

    expect(await games.acceptDraw(MY_URI)).toEqual({ ok: true });
    expect(writer.acceptDraw).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pgn: '1. e4 e5' }),
    );
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'ended',
      outcome: { termination: 'agreement', result: 'draw' },
    });
  });

  it('passes add and stop through to watchGames', () => {
    const { games, watcher } = setup();
    games.add(MY_URI);
    games.stop();
    expect(watcher.add).toHaveBeenCalledWith(MY_URI);
    expect(watcher.stop).toHaveBeenCalled();
  });
});
