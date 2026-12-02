import { Lexicons } from '@atproto/lexicon';
import { FetchRequestError } from '@atproto/oauth-client-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendMove, createGame, replayPGN } from '../../engine/index.js';
import gameLexicon from '../lexicons/app/knightsky/game.json';
import strongRefLexicon from '../lexicons/com/atproto/repo/strongRef.json';
import { createRecordWriter, gameEndFields, inviteLink, parseInviteLink } from '../records.js';
import { ALICE, BOB, CID, GAME, REJECT, START_FEN, game, uri } from './fakes.js';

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

  it.each(['acceptInvite', 'updateGame', 'reject'])(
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

describe('createInvite', () => {
  const lexicons = new Lexicons(/** @type {any} */ ([strongRefLexicon, gameLexicon]));
  const NEW_URI = uri(ALICE, GAME, '3m2bbbbbbbb22');

  /** @param {Response | Error} [answer] what the PDS answers; defaults to a successful create */
  function writerAnswering(answer = Response.json({ uri: NEW_URI, cid: CID[0] })) {
    const fetchHandler = vi.fn(async () => {
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    });
    const writer = createRecordWriter(/** @type {any} */ ({ sub: ALICE, fetchHandler }));
    /** The JSON body of the one createRecord request. */
    const sent = () => JSON.parse(fetchHandler.mock.calls[0][1].body);
    return { writer, fetchHandler, sent };
  }

  // inviteLink() builds on the page's location, which Node doesn't have.
  beforeEach(() => vi.stubGlobal('location', new URL(SITE)));
  afterEach(() => vi.unstubAllGlobals());

  it('writes an untimed invitation to my own repo', async () => {
    const { writer, fetchHandler, sent } = writerAnswering();
    const written = await writer.createInvite({ opponent: BOB, color: 'black' });

    const [path, init] = fetchHandler.mock.calls[0];
    expect(path).toBe('/xrpc/com.atproto.repo.createRecord');
    expect(init.method).toBe('POST');
    expect(sent()).toEqual({ repo: ALICE, collection: GAME, record: written.value });
    expect(written.value).toEqual({
      $type: GAME,
      opponent: BOB,
      color: 'black',
      pgn: '',
      fen: START_FEN,
      status: 'active',
    });
    expect(() => lexicons.assertValidRecord(GAME, written.value)).not.toThrow();
  });

  it('returns the URI, CID and a link that opens the invitation', async () => {
    const { writer } = writerAnswering();
    const written = await writer.createInvite({ opponent: BOB, color: 'white' });
    expect(written).toMatchObject({ uri: NEW_URI, cid: CID[0] });
    expect(parseInviteLink(written.link)).toBe(NEW_URI);
  });

  it('starts a timed game with the full initial time', async () => {
    const { writer } = writerAnswering();
    const clock = { initialMs: 300000, incrementMs: 2000 };
    const { value } = await writer.createInvite({ opponent: BOB, color: 'white', clock });
    expect(value.clock).toEqual({ ...clock, remainingMs: 300000 });
    expect(() => lexicons.assertValidRecord(GAME, value)).not.toThrow();
  });

  /** @param {number} initialMs @param {number} incrementMs */
  const timed = (initialMs, incrementMs) => ({
    opponent: BOB,
    color: 'white',
    clock: { initialMs, incrementMs },
  });

  it.each([
    ['an opponent that is not a DID', { opponent: 'bob.bsky.social', color: 'white' }],
    ['myself as the opponent', { opponent: ALICE, color: 'white' }],
    ['an unknown color', { opponent: BOB, color: 'random' }],
    ['no initial time', timed(0, 0)],
    ['a fractional increment', timed(1000, 0.5)],
    ['an unsafe integer', timed(1e20, 0)],
  ])('refuses %s without writing', async (_name, invite) => {
    const { writer, fetchHandler } = writerAnswering();
    await expect(writer.createInvite(/** @type {any} */ (invite))).rejects.toMatchObject({
      code: 'InvalidRecord',
    });
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it.each([
    [
      'NetworkError',
      new FetchRequestError(new Request('https://alice.pds.test/'), undefined, undefined, {
        cause: new TypeError('Failed to fetch'),
      }),
    ],
    ['RateLimited', Response.json({ error: 'RateLimitExceeded' }, { status: 429 })],
    ['HttpError', Response.json({ error: 'InvalidRequest' }, { status: 400 })],
    ['HttpError', Response.json({ error: 'InternalServerError' }, { status: 500 })],
  ])('rejects with %s when the PDS fails', async (code, answer) => {
    const { writer } = writerAnswering(answer);
    await expect(writer.createInvite({ opponent: BOB, color: 'white' })).rejects.toMatchObject({
      code,
    });
  });

  it('passes login errors through so the UI can ask the player to sign in again', async () => {
    const expired = Object.assign(new Error('Token refresh failed'), { name: 'TokenRefreshError' });
    const { writer } = writerAnswering(expired);
    await expect(writer.createInvite({ opponent: BOB, color: 'white' })).rejects.toBe(expired);
  });
});
