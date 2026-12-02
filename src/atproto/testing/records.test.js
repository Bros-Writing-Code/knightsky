import { describe, expect, it, vi } from 'vitest';
import { appendMove, createGame, replayPGN } from '../../engine/index.js';
import { createRecordWriter, gameEndFields, inviteLink, parseInviteLink } from '../records.js';
import { ALICE, BOB, CID, GAME, REJECT, game, rejection, uri } from './fakes.js';

const GAME_URI = uri(ALICE, GAME, '3m2aaaaaaaa22');
const SITE = 'https://bros-writing-code.github.io/knightsky/';
const MY_RECORD = { uri: GAME_URI, cid: CID[0], value: game() };

/** @param {string} pgn */
function played(pgn) {
  const replayed = replayPGN(pgn);
  if (!replayed.ok) {
    throw new Error(replayed.error);
  }
  return replayed.value;
}

describe('inviteLink and parseInviteLink', () => {
  it('round-trips the game ID through the link', () => {
    const link = inviteLink(GAME_URI, SITE);
    expect(link).toBe(`${SITE}?game=${encodeURIComponent(GAME_URI)}`);
    expect(parseInviteLink(link)).toBe(GAME_URI);
  });

  it('drops any query and hash already on the site URL', () => {
    expect(inviteLink(GAME_URI, `${SITE}?x=1#top`)).toBe(inviteLink(GAME_URI, SITE));
  });

  it('only makes links for game records', () => {
    expect(() => inviteLink(uri(ALICE, REJECT, '3m2aaaaaaaa22'), SITE)).toThrow(TypeError);
    expect(() => inviteLink('not a uri', SITE)).toThrow(TypeError);
  });

  it.each([
    ['not a URL', 'nope'],
    ['no game parameter', SITE],
    ['not an AT-URI', `${SITE}?game=javascript:alert(1)`],
    ['another collection', `${SITE}?game=${encodeURIComponent(uri(BOB, REJECT, 'x'))}`],
  ])('returns null for %s', (_name, link) => {
    expect(parseInviteLink(link)).toBeNull();
  });
});

describe('gameEndFields', () => {
  // Fool's mate: black mates white.
  const mated = played('1. f3 e5 2. g4 Qh4#');

  it('is null while the game is active', () => {
    expect(gameEndFields(createGame(), 'white')).toBeNull();
  });

  it('gives the winner a win and the loser a loss on checkmate', () => {
    expect(gameEndFields(mated, 'black')).toEqual({
      status: 'ended',
      termination: 'checkmate',
      result: 'win',
    });
    expect(gameEndFields(mated, 'white')).toEqual({
      status: 'ended',
      termination: 'checkmate',
      result: 'loss',
    });
  });

  it('maps stalemate to a draw', () => {
    const stalemate = createGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(gameEndFields(stalemate, 'white')).toEqual({
      status: 'ended',
      termination: 'stalemate',
      result: 'draw',
    });
  });

  it("maps the engine's draw reasons to Lexicon terminations", () => {
    const bareKings = createGame('8/8/8/4k3/8/8/8/4K3 w - - 0 1');
    expect(gameEndFields(bareKings, 'black')).toEqual({
      status: 'ended',
      termination: 'insufficientMaterial',
      result: 'draw',
    });
    const fiftyMoves = createGame('4k3/8/8/8/8/8/8/R3K3 w - - 100 80');
    expect(gameEndFields(fiftyMoves, 'white')?.termination).toBe('fiftyMoveRule');
  });

  it('throws on a draw reason it does not know', () => {
    const state = { ...createGame(), status: 'draw', drawReason: 'boredom' };
    expect(() => gameEndFields(/** @type {any} */ (state), 'white')).toThrow(TypeError);
  });
});

describe('createRecordWriter', () => {
  const session = /** @type {any} */ ({ sub: ALICE });

  it.each(['createInvite', 'acceptInvite'])(
    '%s rejects with NotImplemented until it is built',
    async (name) => {
      await expect(createRecordWriter(session)[name]()).rejects.toMatchObject({
        code: 'NotImplemented',
      });
    },
  );

  it.each([
    ['offerDraw', [], { status: 'drawOffered' }],
    ['acceptDraw', [], { status: 'ended', termination: 'agreement', result: 'draw' }],
    ['resign', [], { status: 'ended', termination: 'resignation', result: 'loss' }],
  ])('%s updates my record with the right fields', async (name, args, changes) => {
    const writer = createRecordWriter(session);
    const written = { uri: GAME_URI, cid: CID[1] };
    const updateGame = vi.spyOn(writer, 'updateGame').mockResolvedValue(written);
    await expect(writer[name](MY_RECORD, ...args)).resolves.toBe(written);
    expect(updateGame).toHaveBeenCalledWith(MY_RECORD, changes);
  });

  /**
   * A session whose PDS answers every request with `status` and `body`, or throws `body` if it is
   * an Error.
   *
   * @param {number} [status]
   * @param {any} [body]
   */
  function signedIn(status = 200, body = { uri: GAME_URI, cid: CID[1] }) {
    const fetchHandler = vi.fn(async () => {
      if (body instanceof Error) {
        throw body;
      }
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'RateLimit-Reset': '1800000000' },
      });
    });
    const writer = createRecordWriter(/** @type {any} */ ({ sub: ALICE, fetchHandler }));
    /** The path and JSON input of request `n`. */
    const sent = (n = 0) => {
      const [path, init] = fetchHandler.mock.calls[n];
      expect(init.method).toBe('POST');
      return { path, input: JSON.parse(init.body) };
    };
    return { writer, fetchHandler, sent };
  }

  describe('updateGame', () => {
    it('replaces my record only if it is still the version I read', async () => {
      const { writer, sent } = signedIn();
      await expect(writer.updateGame(MY_RECORD, { status: 'drawOffered' })).resolves.toEqual({
        uri: GAME_URI,
        cid: CID[1],
      });
      expect(sent()).toEqual({
        path: '/xrpc/com.atproto.repo.putRecord',
        input: {
          repo: ALICE,
          collection: GAME,
          rkey: '3m2aaaaaaaa22',
          record: game({ status: 'drawOffered' }),
          swapRecord: CID[0],
        },
      });
    });

    it('removes a field whose change is undefined', async () => {
      const clock = { initialMs: 60000, incrementMs: 0, remainingMs: 60000 };
      const { writer, sent } = signedIn();
      await writer.updateGame({ ...MY_RECORD, value: game({ clock }) }, { clock: undefined });
      expect(sent().input.record).toEqual(game());
    });

    it('rejects with StaleRecord when my record changed since I read it', async () => {
      const { writer } = signedIn(400, { error: 'InvalidSwap', message: 'Record was at bafy…' });
      await expect(writer.updateGame(MY_RECORD, { status: 'active' })).rejects.toMatchObject({
        code: 'StaleRecord',
        uri: GAME_URI,
        cid: CID[0],
      });
    });

    it.each([
      ['ended without termination and result', { status: 'ended' }],
      ['ended without result', { status: 'ended', termination: 'checkmate' }],
      ['a result while active', { result: 'win' }],
      ['a value outside the Lexicon', { status: 'paused' }],
      ['an empty FEN', { fen: '' }],
      ['a change to color', { color: 'black' }],
      ['a change to opponent', { opponent: BOB }],
      ['a change to challenge', { challenge: undefined }],
    ])('rejects %s with InvalidRecord and writes nothing', async (_name, changes) => {
      const { writer, fetchHandler } = signedIn();
      await expect(
        writer.updateGame(MY_RECORD, /** @type {any} */ (changes)),
      ).rejects.toMatchObject({ code: 'InvalidRecord' });
      expect(fetchHandler).not.toHaveBeenCalled();
    });

    it.each([
      ['the opponent', { ...MY_RECORD, uri: uri(BOB, GAME, '3m2aaaaaaaa22') }],
      ['a reject record', { ...MY_RECORD, uri: uri(ALICE, REJECT, '3m2aaaaaaaa22') }],
    ])('rejects a record of %s with NotMyRecord', async (_name, record) => {
      const { writer, fetchHandler } = signedIn();
      await expect(writer.updateGame(record, { status: 'active' })).rejects.toMatchObject({
        code: 'NotMyRecord',
      });
      expect(fetchHandler).not.toHaveBeenCalled();
    });

    it.each([
      ['RateLimited', 429, { error: 'RateLimitExceeded' }, { status: 429, resetAt: 1800000000000 }],
      ['HttpError', 500, { error: 'InternalServerError' }, { status: 500 }],
      ['NetworkError', 200, new TypeError('Failed to fetch'), {}],
    ])('reports a failed write as %s', async (code, status, body, fields) => {
      const { writer } = signedIn(status, body);
      await expect(writer.updateGame(MY_RECORD, { status: 'active' })).rejects.toMatchObject({
        code,
        ...fields,
      });
    });
  });

  describe('reject', () => {
    const theirs = { uri: uri(BOB, GAME, '3m2bbbbbbbb22'), cid: CID[2], value: game() };

    it("writes a reject record about that exact version of the opponent's record", async () => {
      const written = { uri: uri(ALICE, REJECT, '3m2cccccccc22'), cid: CID[3] };
      const { writer, sent } = signedIn(200, written);
      await expect(writer.reject(theirs, 'illegalMove', 'Nf3 is not legal')).resolves.toEqual(
        written,
      );
      expect(sent()).toEqual({
        path: '/xrpc/com.atproto.repo.createRecord',
        input: {
          repo: ALICE,
          collection: REJECT,
          record: rejection(theirs.uri, CID[2], { message: 'Nf3 is not legal' }),
        },
      });
    });

    it('leaves out the message when there is none', async () => {
      const { writer, sent } = signedIn();
      await writer.reject(theirs, 'badFEN');
      expect(sent().input.record).toEqual(rejection(theirs.uri, CID[2], { reason: 'badFEN' }));
    });

    it('rejects a message longer than the Lexicon allows with InvalidRecord', async () => {
      const { writer, fetchHandler } = signedIn();
      await expect(writer.reject(theirs, 'badFEN', 'x'.repeat(201))).rejects.toMatchObject({
        code: 'InvalidRecord',
      });
      expect(fetchHandler).not.toHaveBeenCalled();
    });

    it.each([
      ['my own game', MY_RECORD],
      ['a reject record', { ...theirs, uri: uri(BOB, REJECT, '3m2bbbbbbbb22') }],
    ])('rejects %s as the subject with InvalidSubject', async (_name, record) => {
      const { writer, fetchHandler } = signedIn();
      await expect(writer.reject(record, 'illegalMove')).rejects.toMatchObject({
        code: 'InvalidSubject',
      });
      expect(fetchHandler).not.toHaveBeenCalled();
    });
  });

  /**
   * @param {string} pgn the game before the move
   * @param {string} uci the move
   * @param {any} [color] my color
   * @param {any} [clock]
   */
  async function postMove(pgn, uci, color = 'white', clock = undefined) {
    const writer = createRecordWriter(session);
    const updateGame = vi.spyOn(writer, 'updateGame').mockResolvedValue({ uri: '', cid: '' });
    const appended = appendMove(pgn, uci);
    if (!appended.ok) {
      throw new Error(appended.error);
    }
    const myRecord = { ...MY_RECORD, value: game({ color, pgn }) };
    await writer.postMove(myRecord, { ...appended.value, clock });
    return updateGame.mock.calls[0][1];
  }

  it('postMove writes the new PGN and FEN as an active game', async () => {
    expect(await postMove('', 'e2e4')).toEqual({
      pgn: '1. e4',
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
      status: 'active',
    });
  });

  it('postMove ends the game in the same write when the move mates', async () => {
    expect(await postMove('1. f3 e5 2. g4', 'd8h4', 'black')).toMatchObject({
      pgn: '1. f3 e5 2. g4 Qh4#',
      status: 'ended',
      termination: 'checkmate',
      result: 'win',
    });
  });

  it('postMove passes the clock through in timed games', async () => {
    const clock = { initialMs: 60000, incrementMs: 0, remainingMs: 59000, movedAt: 'now' };
    expect(await postMove('', 'e2e4', 'white', clock)).toMatchObject({ clock });
  });
});
