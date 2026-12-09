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
function setup({ now } = {}) {
  let report;
  const watcher = { add: vi.fn(), stop: vi.fn() };
  const watch = vi.fn((options) => {
    report = options;
    return watcher;
  });
  let writes = 0;
  const writer = {
    cancelInvite: vi.fn(async () => {}),
    postMove: vi.fn(async (myRecord, { pgn, state, clock }) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: {
        ...myRecord.value,
        pgn,
        fen: GameStatetoFEN(state),
        status: 'active',
        ...(clock && { clock }),
      },
    })),
    resign: vi.fn(async (myRecord, game) => ({
      uri: myRecord.uri,
      cid: `mine-${++writes}`,
      value: {
        ...myRecord.value,
        pgn: game.pgn,
        fen: GameStatetoFEN(game.state),
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      },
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
  const games = createOnlineGames({ myDid: ALICE, writer, watch, onChange, onError, now });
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

  it('accepts a resignation that comes with their move, and records it with that move', () => {
    const { games, writer, change } = accepted();
    change('opponentUpdated', myInvite('mine-1', { pgn: '1. e4' }), bobRecord('bob-0'));
    change(
      'opponentUpdated',
      myInvite('mine-1', { pgn: '1. e4' }),
      bobRecord('bob-1', {
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      }),
    );
    expect(writer.reject).not.toHaveBeenCalled();
    expect(games.get(MY_URI)).toMatchObject({
      phase: 'ended',
      pgn: '1. e4 e5',
      outcome: { termination: 'resignation', result: 'win' },
    });
    expect(writer.updateGame).toHaveBeenCalledWith(
      expect.objectContaining({ cid: 'mine-1' }),
      expect.objectContaining({
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'resignation',
        result: 'win',
      }),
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

  describe('resign', () => {
    const ENDED = { phase: 'ended', outcome: { termination: 'resignation', result: 'loss' } };

    it('ends the game on my turn and keeps it ended when the record echoes', async () => {
      const { games, writer, change } = accepted();
      await expect(games.resign(MY_URI)).resolves.toEqual({ ok: true });
      expect(writer.resign).toHaveBeenCalledWith(
        expect.objectContaining({ cid: 'mine-0' }),
        expect.objectContaining({ pgn: '' }),
      );
      expect(games.get(MY_URI)).toMatchObject(ENDED);

      const echo = myInvite('mine-1', {
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
      change('myRecordUpdated', echo, bobRecord('bob-0'));
      expect(games.get(MY_URI)).toMatchObject(ENDED);
    });

    it('also works on their turn', async () => {
      const { games, writer } = accepted();
      await games.move(MY_URI, 'e2e4');
      expect(games.get(MY_URI).phase).toBe('theirTurn');
      await expect(games.resign(MY_URI)).resolves.toEqual({ ok: true });
      expect(writer.resign).toHaveBeenCalledWith(
        expect.objectContaining({ cid: 'mine-1' }),
        expect.objectContaining({ pgn: '1. e4' }),
      );
      expect(games.get(MY_URI)).toMatchObject({ ...ENDED, pgn: '1. e4' });
    });

    it('is refused without a write while waiting', async () => {
      const { games, writer, change } = setup();
      change('added', myInvite(), null);
      await expect(games.resign(MY_URI)).resolves.toMatchObject({ ok: false });
      expect(writer.resign).not.toHaveBeenCalled();
    });

    it('is refused without a write once the game has ended', async () => {
      const { games, writer } = accepted();
      await games.resign(MY_URI);
      await expect(games.resign(MY_URI)).resolves.toMatchObject({ ok: false });
      expect(writer.resign).toHaveBeenCalledTimes(1);
    });

    it('resigns after a rejection, without the rejected move', async () => {
      const { games, writer, change } = accepted();
      await games.move(MY_URI, 'e2e4');
      const mine = myInvite('mine-1', { pgn: '1. e4' });
      change('rejected', mine, bobRecord('bob-0'), {
        uri: uri(BOB, 'app.knightsky.reject', '3kr'),
        cid: 'r',
        value: { subject: { uri: mine.uri, cid: mine.cid }, reason: 'illegalMove' },
      });
      await expect(games.resign(MY_URI)).resolves.toEqual({ ok: true });
      expect(writer.resign).toHaveBeenCalledWith(
        expect.objectContaining({ cid: 'mine-1' }),
        expect.objectContaining({ pgn: '' }),
      );
      expect(games.get(MY_URI)).toMatchObject({ ...ENDED, pgn: '', rejection: null });
    });

    it('a rejected resignation puts the game back in play, and I can resign again', async () => {
      const { games, writer, change } = accepted();
      await games.move(MY_URI, 'e2e4');
      await games.resign(MY_URI);
      const resigned = myInvite('mine-2', {
        pgn: '1. e4',
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
      const rejection = {
        uri: uri(BOB, 'app.knightsky.reject', '3kr'),
        cid: 'r',
        value: { subject: { uri: resigned.uri, cid: resigned.cid }, reason: 'illegalMove' },
      };
      // Bob replied before his rejection arrived; with my game over, his move was not shown.
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5' });
      change('opponentUpdated', resigned, reply);
      expect(games.get(MY_URI).phase).toBe('ended');

      change('rejected', resigned, reply, rejection);
      expect(games.get(MY_URI)).toMatchObject({
        phase: 'myTurn',
        pgn: '1. e4 e5',
        outcome: null,
        rejection: { reason: 'illegalMove' },
      });

      await expect(games.resign(MY_URI)).resolves.toEqual({ ok: true });
      expect(writer.resign).toHaveBeenLastCalledWith(
        expect.objectContaining({ cid: 'mine-2' }),
        expect.objectContaining({ pgn: '1. e4 e5' }),
      );
      expect(games.get(MY_URI)).toMatchObject({ ...ENDED, rejection: null });
    });

    it("keeps a rejection of my resignation that arrives before the write's response", async () => {
      const { games, writer, change } = accepted();
      const resigned = myInvite('mine-1', {
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      });
      /** @type {(record: any) => void} */
      let respond = () => {};
      writer.resign.mockImplementationOnce(() => new Promise((resolve) => (respond = resolve)));
      const resigning = games.resign(MY_URI);
      change('myRecordUpdated', resigned, bobRecord('bob-0'));
      change('rejected', resigned, bobRecord('bob-0'), {
        uri: uri(BOB, 'app.knightsky.reject', '3kr'),
        cid: 'r',
        value: { subject: { uri: resigned.uri, cid: resigned.cid }, reason: 'illegalMove' },
      });
      respond(resigned);
      await resigning;
      expect(games.get(MY_URI)).toMatchObject({
        phase: 'myTurn',
        rejection: { reason: 'illegalMove' },
      });
    });

    it('writes the agreed position when the opponent is ahead of my record', async () => {
      const { games, writer, change } = accepted();
      await games.move(MY_URI, 'e2e4');
      change('opponentUpdated', myInvite(), bobRecord('bob-1', { pgn: '1. e4 e5' }));
      await games.resign(MY_URI);
      expect(writer.resign).toHaveBeenCalledWith(
        expect.objectContaining({ cid: 'mine-1' }),
        expect.objectContaining({ pgn: '1. e4 e5' }),
      );
      expect(games.get(MY_URI)).toMatchObject({ ...ENDED, pgn: '1. e4 e5' });
    });

    it('keeps the game going when the write fails', async () => {
      const { games, writer } = accepted();
      writer.resign.mockRejectedValueOnce(
        Object.assign(new Error('offline'), { code: 'NetworkError' }),
      );
      await expect(games.resign(MY_URI)).resolves.toEqual({
        ok: false,
        error: 'offline',
        code: 'NetworkError',
      });
      expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', error: null });
    });

    it('reports canResign in the view', async () => {
      const waiting = setup();
      waiting.change('added', myInvite(), null);
      expect(waiting.games.get(MY_URI).canResign).toBe(false);

      const { games } = accepted();
      expect(games.get(MY_URI).canResign).toBe(true);
      const resigning = games.resign(MY_URI);
      expect(games.get(MY_URI).canResign).toBe(false);
      await resigning;
      expect(games.get(MY_URI).canResign).toBe(false); // ended

      const rejected = accepted();
      await rejected.games.move(MY_URI, 'e2e4');
      const mine = myInvite('mine-1', { pgn: '1. e4' });
      rejected.change('rejected', mine, bobRecord('bob-0'), {
        uri: uri(BOB, 'app.knightsky.reject', '3kr'),
        cid: 'r',
        value: { subject: { uri: mine.uri, cid: mine.cid }, reason: 'illegalMove' },
      });
      expect(rejected.games.get(MY_URI).canResign).toBe(true);
    });

    it('tells the UI when a resign starts', async () => {
      const { games, onChange } = accepted();
      onChange.mockClear();
      const resigning = games.resign(MY_URI);
      expect(onChange).toHaveBeenCalledWith(MY_URI, 'updated');
      await resigning;
    });

    it('refuses a move while the resign write is in flight', async () => {
      const { games, writer } = accepted();
      const resigning = games.resign(MY_URI);
      const moving = games.move(MY_URI, 'e2e4');
      await expect(moving).resolves.toEqual({ ok: false, error: 'You are resigning this game' });
      await expect(resigning).resolves.toEqual({ ok: true });
      expect(writer.postMove).not.toHaveBeenCalled();
    });

    it('refuses a draw offer while the resign write is in flight', async () => {
      const { games, writer } = accepted();
      const resigning = games.resign(MY_URI);
      expect(await games.offerDraw(MY_URI)).toEqual({
        ok: false,
        error: 'Still saving the last change',
      });
      await expect(resigning).resolves.toEqual({ ok: true });
      expect(writer.offerDraw).not.toHaveBeenCalled();
    });
  });

  describe('cancelInvite (#225)', () => {
    const deleted = (recordUri) =>
      Object.assign(new Error('deleted'), { code: 'RecordNotFound', uri: recordUri });
    const failure = Object.assign(new Error('offline'), { code: 'NetworkError' });

    /** My open invite, and how often the UI was told about a game that is gone. */
    function invited() {
      const ctx = setup();
      ctx.change('added', myInvite(), null);
      let drops = 0;
      ctx.onChange.mockImplementation((id) => {
        drops += ctx.games.get(id) ? 0 : 1;
      });
      return { ...ctx, drops: () => drops };
    }

    /** Starts a cancel whose write settles when the test says so. */
    function cancelling() {
      const ctx = invited();
      let settle;
      ctx.writer.cancelInvite.mockImplementationOnce(
        () => new Promise((resolve, reject) => (settle = { resolve, reject })),
      );
      return { ...ctx, result: ctx.games.cancelInvite(MY_URI), settle };
    }

    it('allows it only for my own invite that nobody accepted', () => {
      const { games, change } = setup();
      change('added', myInvite(), null);
      expect(games.get(MY_URI).canCancel).toBe(true);
      change('opponentUpdated', myInvite(), bobRecord('bob-0'));
      expect(games.get(MY_URI).canCancel).toBe(false);
    });

    it('does not allow it for an invite I accepted, whose record is not read yet', async () => {
      const { games, report, writer } = setup();
      const myRecord = myInvite('mine-0', { challenge: { uri: BOB_URI, cid: 'bob-0' } });
      const game = { gameId: BOB_URI, opponentDid: BOB, myRecord, opponentRecord: null };
      report.onChange(BOB_URI, { type: 'added', game });
      expect(games.get(BOB_URI)).toMatchObject({
        phase: 'waiting',
        canCancel: false,
        openInvite: false,
      });
      await expect(games.cancelInvite(BOB_URI)).resolves.toMatchObject({ ok: false });
      expect(writer.cancelInvite).not.toHaveBeenCalled();
    });

    it('does not allow it once the game ended, or when I refused an accepted game', () => {
      const ended = setup();
      const end = { status: 'ended', termination: 'resignation', result: 'loss' };
      ended.change('added', myInvite('mine-0', end), null);
      expect(ended.games.get(MY_URI).canCancel).toBe(false);

      const refused = setup();
      refused.change('opponentUpdated', myInvite(), bobRecord('bob-0', { pgn: '1. e4 e5' }));
      expect(refused.games.get(MY_URI)).toMatchObject({ phase: 'waiting', canCancel: false });
    });

    it('deletes my record and drops the game', async () => {
      const { games, writer, drops } = invited();
      await expect(games.cancelInvite(MY_URI)).resolves.toEqual({ ok: true });
      expect(writer.cancelInvite).toHaveBeenCalledWith(expect.objectContaining({ cid: 'mine-0' }));
      expect(games.list()).toEqual([]);
      expect(drops()).toBe(1);
    });

    it('keeps the invite when the delete fails, and allows another try', async () => {
      const { games, writer } = invited();
      writer.cancelInvite.mockRejectedValueOnce(failure);
      await expect(games.cancelInvite(MY_URI)).resolves.toEqual({
        ok: false,
        error: 'offline',
        code: 'NetworkError',
      });
      expect(games.get(MY_URI)).toMatchObject({
        phase: 'waiting',
        canCancel: true,
        openInvite: true,
      });
      await expect(games.cancelInvite(MY_URI)).resolves.toEqual({ ok: true });
    });

    it('starts no second cancel while one is being saved', async () => {
      const { games, writer, result, settle } = cancelling();
      expect(games.get(MY_URI).canCancel).toBe(false);
      await expect(games.cancelInvite(MY_URI)).resolves.toMatchObject({ ok: false });
      expect(writer.cancelInvite).toHaveBeenCalledTimes(1);
      settle.resolve();
      await result;
    });

    it('keeps an acceptance that arrives during a cancel that fails', async () => {
      const { games, change, result, settle } = cancelling();
      change('opponentUpdated', myInvite(), bobRecord('bob-0'));
      settle.reject(Object.assign(new Error('accepted'), { code: 'AlreadyAccepted' }));
      await expect(result).resolves.toMatchObject({ ok: false, code: 'AlreadyAccepted' });
      expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', canCancel: false });
    });

    it.each([
      ['succeeds', (settle) => settle.resolve()],
      ['loses its response', (settle) => settle.reject(failure)],
    ])('drops the game once when the delete event comes first and the write %s', async (_, end) => {
      const { games, report, onError, drops, result, settle } = cancelling();
      report.onError(MY_URI, deleted(MY_URI));
      expect(games.get(MY_URI)).toBeUndefined();
      end(settle);
      await expect(result).resolves.toEqual({ ok: true });
      expect(drops()).toBe(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('also drops it when an acceptance and then the delete event arrive first', async () => {
      const { games, change, report, onError, result, settle } = cancelling();
      change('opponentUpdated', myInvite(), bobRecord('bob-0'));
      report.onError(MY_URI, deleted(MY_URI));
      settle.resolve();
      await expect(result).resolves.toEqual({ ok: true });
      expect(games.list()).toEqual([]);
      expect(onError).not.toHaveBeenCalled();
    });

    it('ignores late changes and errors of a cancelled game', async () => {
      const { games, change, report, onChange, onError } = invited();
      await games.cancelInvite(MY_URI);
      onChange.mockClear();
      change('opponentUpdated', myInvite(), bobRecord('bob-0'));
      report.onError(MY_URI, deleted(MY_URI));
      report.onError(MY_URI, failure);
      expect(games.list()).toEqual([]);
      expect(onChange).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    });

    it('drops an invite cancelled in another tab, without an error', () => {
      const { games, report, onError, drops } = invited();
      report.onError(MY_URI, deleted(MY_URI));
      expect(games.list()).toEqual([]);
      expect(drops()).toBe(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('keeps a started game, and one I accepted, when the invitation is deleted', () => {
      const started = accepted();
      started.report.onError(MY_URI, deleted(MY_URI));
      expect(started.games.get(MY_URI).phase).toBe('myTurn');
      expect(started.onError).toHaveBeenCalledTimes(1);

      const { games, report, onError } = setup();
      const myRecord = myInvite('mine-0', { challenge: { uri: BOB_URI, cid: 'bob-0' } });
      const game = { gameId: BOB_URI, opponentDid: BOB, myRecord, opponentRecord: null };
      report.onChange(BOB_URI, { type: 'added', game });
      report.onError(BOB_URI, deleted(BOB_URI));
      expect(games.get(BOB_URI)).toBeDefined();
      expect(onError).toHaveBeenCalledTimes(1);
    });
  });

  describe('clock (#65)', () => {
    const START = Date.parse('2026-12-07T12:00:00.000Z');
    const at = (seconds) => new Date(START + seconds * 1000).toISOString();
    /** 3+2: 180 s each, 2 s added after each move. */
    const timed = (movedAt, remainingMs = 180000) => ({
      initialMs: 180000,
      incrementMs: 2000,
      remainingMs,
      ...(movedAt && { movedAt }),
    });

    /** A timed game, me White, with my clock driven by `time.now`. */
    function timedGame() {
      const time = { now: START };
      const ctx = setup({ now: () => time.now });
      const invite = myInvite('mine-0', { clock: timed() });
      ctx.change('added', invite, null);
      ctx.change('opponentUpdated', invite, bobRecord('bob-0', { clock: timed() }));
      return { ...ctx, time };
    }

    it('is null for an untimed game', () => {
      const { games } = accepted();
      expect(games.clock(MY_URI)).toBeNull();
      expect(games.get(MY_URI).timeControl).toBeNull();
    });

    it("gives the game's time control from my record", () => {
      const { games } = timedGame();
      expect(games.get(MY_URI).timeControl).toEqual({ initialMs: 180000, incrementMs: 2000 });
    });

    it("writes my time with each move and runs the opponent's clock after it", async () => {
      const { games, writer, time } = timedGame();
      expect(games.clock(MY_URI)).toMatchObject({ white: 180000, running: null });

      time.now = START + 5000; // White's clock starts with White's first move
      await games.move(MY_URI, 'e2e4');
      expect(writer.postMove).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ clock: timed(at(5), 182000) }),
      );
      time.now = START + 15000;
      expect(games.clock(MY_URI)).toEqual({
        white: 182000,
        black: 170000,
        running: 'black',
        flagged: null,
      });
    });

    it('accepts a reply whose clock adds up', async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      time.now = START + 10000;
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(10), 172000) });
      change('opponentUpdated', myInvite(), reply);

      expect(writer.reject).not.toHaveBeenCalled();
      expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', pgn: '1. e4 e5' });
    });

    it('rejects a reply whose clock does not add up, with badClock', async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      time.now = START + 60000;
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(60), 182000) });
      change('opponentUpdated', myInvite(), reply);

      expect(writer.reject).toHaveBeenCalledWith(reply, 'badClock', expect.any(String));
      expect(games.get(MY_URI)).toMatchObject({ refused: 'badClock', pgn: '1. e4' });
    });

    it('accepts a draw offer sent on my turn after their move, with an increment over 2 s', async () => {
      const time = { now: START };
      const ctx = setup({ now: () => time.now });
      /** 5+3: the increment is more than the 2 s tolerance, so counting it twice would fail. */
      const blitz = (movedAt, remainingMs = 300000) => ({
        initialMs: 300000,
        incrementMs: 3000,
        remainingMs,
        ...(movedAt && { movedAt }),
      });
      const invite = myInvite('mine-0', { clock: blitz() });
      ctx.change('added', invite, null);
      ctx.change('opponentUpdated', invite, bobRecord('bob-0', { clock: blitz() }));
      await ctx.games.move(MY_URI, 'e2e4');
      time.now = START + 10000;
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: blitz(at(10), 293000) });
      ctx.change('opponentUpdated', myInvite(), reply);
      time.now = START + 12000;
      const offer = bobRecord('bob-2', {
        pgn: '1. e4 e5',
        status: 'drawOffered',
        clock: blitz(at(10), 293000),
      });
      ctx.change('opponentUpdated', myInvite(), offer);

      expect(ctx.writer.reject).not.toHaveBeenCalled();
      expect(ctx.games.get(MY_URI)).toMatchObject({ drawOffered: true, refused: null });
    });

    it('refuses my move once my time has run out', async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(0), 182000) });
      change('opponentUpdated', myInvite(), reply);
      time.now = START + 185000; // 182 s left, plus the 2 s tolerance

      expect(games.clock(MY_URI)).toMatchObject({ white: 0, running: 'white', flagged: 'white' });
      expect(await games.move(MY_URI, 'g1f3')).toEqual({ ok: false, error: 'You ran out of time' });
      expect(writer.postMove).toHaveBeenCalledTimes(1);
    });

    it('refuses my move as soon as my clock reads 0, before the tolerance', async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(0), 182000) });
      change('opponentUpdated', myInvite(), reply);
      time.now = START + 182000; // 0:00, but the opponent can't claim for 2 s yet

      expect(games.clock(MY_URI)).toMatchObject({ white: 0, running: 'white', flagged: null });
      expect(await games.move(MY_URI, 'g1f3')).toEqual({ ok: false, error: 'You ran out of time' });
      expect(writer.postMove).toHaveBeenCalledTimes(1);
    });

    it('#178: claims a win once the opponent runs out of time', async () => {
      const { games, writer, time } = timedGame();
      time.now = START + 5000;
      await games.move(MY_URI, 'e2e4');
      time.now = START + 187000; // Bob's 180 s ran from 5 s, plus the 2 s tolerance
      expect(await games.claimTimeout(MY_URI)).toEqual({ ok: true });

      expect(writer.updateGame).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          pgn: '1. e4',
          status: 'ended',
          termination: 'timeout',
          result: 'win',
        }),
      );
      expect(games.get(MY_URI)).toMatchObject({
        phase: 'ended',
        outcome: { termination: 'timeout', result: 'win' },
      });
    });

    it('#178: concedes on time with their last move when I run out', async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(0), 182000) });
      change('opponentUpdated', myInvite(), reply);
      time.now = START + 185000;
      expect(await games.claimTimeout(MY_URI)).toEqual({ ok: true });

      expect(writer.updateGame).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ pgn: '1. e4 e5', termination: 'timeout', result: 'loss' }),
      );
    });

    it('#178: claims nothing before time runs out or in an untimed game', async () => {
      const { games, writer, time } = timedGame();
      time.now = START + 5000;
      await games.move(MY_URI, 'e2e4');
      time.now = START + 180000;
      expect(await games.claimTimeout(MY_URI)).toMatchObject({ ok: false });
      expect((await accepted().games.claimTimeout(MY_URI)).ok).toBe(false);
      expect(writer.updateGame).not.toHaveBeenCalled();
    });

    it("#178: ends my game when the opponent's timeout claim is true", async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(0), 182000) });
      change('opponentUpdated', myInvite(), reply);
      const claim = (cid) =>
        bobRecord(cid, {
          pgn: '1. e4 e5',
          status: 'ended',
          termination: 'timeout',
          result: 'win',
          clock: timed(at(0), 182000),
        });
      time.now = START + 100000; // too early: rejected
      change('opponentUpdated', myInvite(), claim('bob-2'));
      expect(writer.reject).toHaveBeenCalledWith(claim('bob-2'), 'badClock', expect.any(String));

      time.now = START + 185000;
      change('opponentUpdated', myInvite(), claim('bob-3'));
      expect(writer.updateGame).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          pgn: '1. e4 e5',
          status: 'ended',
          termination: 'timeout',
          result: 'loss',
        }),
      );
      expect(games.get(MY_URI)).toMatchObject({
        phase: 'ended',
        outcome: { termination: 'timeout', result: 'loss' },
      });
    });

    it("#178: rejects a timeout claim that backdates their last move's clock", async () => {
      const { games, writer, change, time } = timedGame();
      await games.move(MY_URI, 'e2e4');
      time.now = START + 10000;
      const reply = bobRecord('bob-1', { pgn: '1. e4 e5', clock: timed(at(10), 172000) });
      change('opponentUpdated', myInvite(), reply);
      // Their move was at 10 s, so my 182 s run out at 194 s with the tolerance. Moving their
      // movedAt back to 0 s would make that 184 s, so a claim at 185 s would pass.
      time.now = START + 185000;
      const backdated = bobRecord('bob-2', {
        pgn: '1. e4 e5',
        status: 'ended',
        termination: 'timeout',
        result: 'win',
        clock: timed(at(0), 172000),
      });
      change('opponentUpdated', myInvite(), backdated);

      expect(writer.reject).toHaveBeenCalledWith(backdated, 'badClock', expect.any(String));
      expect(writer.updateGame).not.toHaveBeenCalled();
      expect(games.get(MY_URI)).toMatchObject({ phase: 'myTurn', outcome: null });
    });

    it('stops the clocks at the last move once the game has ended', async () => {
      const { games, time } = timedGame();
      time.now = START + 5000;
      await games.move(MY_URI, 'e2e4');
      time.now = START + 20000;
      await games.resign(MY_URI);
      time.now = START + 100000;

      expect(games.clock(MY_URI)).toEqual({
        white: 182000,
        black: 180000,
        running: null,
        flagged: null,
      });
    });
  });
});
