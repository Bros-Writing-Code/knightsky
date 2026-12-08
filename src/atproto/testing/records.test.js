import { Lexicons, ValidationError } from '@atproto/lexicon';
import { FetchRequestError } from '@atproto/oauth-client-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_CONTROLS } from '../../app/chessground-demo/timeControl.js';
import { challengeTerms, defaultForm } from '../../app/knightsky/challengeModel.js';
import { appendMove, createGame, replayPGN } from '../../engine/index.js';
import { clockState, nextClock } from '../clock.js';
import gameLexicon from '../lexicons/app/knightsky/game.json';
import strongRefLexicon from '../lexicons/com/atproto/repo/strongRef.json';
import {
  createRecordWriter,
  drawState,
  endFieldsFromOpponent,
  gameEndFields,
  inviteLink,
  parseInviteLink,
} from '../records.js';
import {
  AFTER_E4,
  ALICE,
  BOB,
  CAROL,
  CID,
  GAME,
  REJECT,
  START_FEN,
  fakeNetwork,
  game,
  rejection,
  uri,
} from './fakes.js';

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

describe('drawState (#116)', () => {
  const active = (pgn) => ({ status: 'active', pgn });
  const offered = (pgn) => ({ status: 'drawOffered', pgn });

  it('is none with no offer', () => {
    expect(drawState(active('1. e4'), active('1. e4 e5'))).toBe('none');
    expect(drawState(active(''), active(''))).toBe('none');
  });

  it('sees the opponent’s offer made with their move', () => {
    expect(drawState(active('1. e4'), offered('1. e4 e5'))).toBe('theyOffered');
  });

  it('sees my own offer until the opponent answers', () => {
    expect(drawState(offered('1. e4 e5'), active('1. e4'))).toBe('iOffered');
  });

  it('treats an offer as declined once the other player moves', () => {
    // I offered with 2. Nf3; they answered 2... Nc6 instead of accepting. My record still says
    // drawOffered until my next move, but the offer no longer stands.
    expect(drawState(offered('1. e4 e5 2. Nf3'), active('1. e4 e5 2. Nf3 Nc6'))).toBe('none');
    // Same from their side: they offered, I moved on.
    expect(drawState(active('1. e4 e5 2. Nf3 Nc6'), offered('1. e4 e5 2. Nf3'))).toBe('none');
  });

  it('keeps an offer made on my turn standing once offerDraw syncs my record', () => {
    // Black played 1... e5, then White offered. offerDraw writes Black's latest PGN to White's
    // record, so both records hold the same moves and the offer stands until Black moves again.
    expect(drawState(offered('1. e4 e5'), active('1. e4 e5'))).toBe('iOffered');
    expect(drawState(active('1. e4 e5'), offered('1. e4 e5'))).toBe('theyOffered');
    expect(drawState(offered('1. e4 e5'), active('1. e4 e5 2. Nf3'))).toBe('none');
  });

  it('prefers theyOffered when both offered, so the game can end', () => {
    expect(drawState(offered('1. e4'), offered('1. e4 e5'))).toBe('theyOffered');
  });

  it('is agreed once either record ends by agreement', () => {
    const agreed = { status: 'ended', termination: 'agreement', result: 'draw', pgn: '1. e4 e5' };
    expect(drawState(offered('1. e4 e5'), agreed)).toBe('agreed');
    expect(drawState(agreed, offered('1. e4 e5'))).toBe('agreed');
  });

  it('only reports agreed when a standing offer backs the agreement (#133 review)', () => {
    const agreement = (pgn) => ({ status: 'ended', termination: 'agreement', result: 'draw', pgn });
    // They accepted while my offer stood.
    expect(drawState(offered('1. e4 e5'), agreement('1. e4 e5'))).toBe('agreed');
    // They claim an agreement, but I never offered: ignored.
    expect(drawState(active('1. e4 e5'), agreement('1. e4 e5'))).toBe('none');
    // They claim an agreement after my offer was declined by their move: ignored.
    expect(drawState(offered('1. e4'), agreement('1. e4 e5'))).toBe('none');
    // I accepted their standing offer.
    expect(drawState(agreement('1. e4 e5'), offered('1. e4 e5'))).toBe('agreed');
    // Both records say agreement (e.g. after I mirrored theirs with endFieldsFromOpponent).
    expect(drawState(agreement('1. e4 e5'), agreement('1. e4 e5'))).toBe('agreed');
  });

  it('is none once the game ended another way', () => {
    const resigned = { status: 'ended', termination: 'resignation', result: 'loss', pgn: '1. e4' };
    expect(drawState(offered('1. e4 e5'), resigned)).toBe('none');
  });

  it('ignores a result token at the end of the PGN', () => {
    expect(drawState(active('1. e4 *'), offered('1. e4 e5 *'))).toBe('theyOffered');
  });

  it('counts real moves when another client adds tags and comments', () => {
    // My offer stands: the opponent's record has the same two moves, plus a tag and comments.
    // Counting words would see more "moves" there and wrongly call my offer declined.
    const theirs = active('[Event "Casual"]\n1. e4 {Good move} e5 {Thinking about it}');
    expect(drawState(offered('1. e4 e5'), theirs)).toBe('iOffered');
  });

  it('ignores an offer in a record whose PGN is not a valid game', () => {
    expect(drawState(active('1. e4'), offered('1. e4 e4'))).toBe('none');
    expect(drawState(offered('1. e4 Ke2??'), active('1. e4'))).toBe('none');
  });
});

describe('endFieldsFromOpponent (#118)', () => {
  it('flips the result and keeps the termination', () => {
    expect(
      endFieldsFromOpponent({ status: 'ended', termination: 'resignation', result: 'loss' }),
    ).toEqual({ status: 'ended', termination: 'resignation', result: 'win' });
    expect(
      endFieldsFromOpponent({ status: 'ended', termination: 'checkmate', result: 'win' }),
    ).toEqual({ status: 'ended', termination: 'checkmate', result: 'loss' });
    expect(
      endFieldsFromOpponent({ status: 'ended', termination: 'agreement', result: 'draw' }),
    ).toEqual({ status: 'ended', termination: 'agreement', result: 'draw' });
  });

  it('is null while the opponent’s record is not ended', () => {
    expect(endFieldsFromOpponent({ status: 'active' })).toBeNull();
    expect(endFieldsFromOpponent({ status: 'drawOffered' })).toBeNull();
  });

  it('matches gameEndFields for the other color after a checkmate', () => {
    const fools = replayPGN('1. f3 e5 2. g4 Qh4#');
    if (!fools.ok) {
      throw new Error(fools.error);
    }
    const black = gameEndFields(fools.value, 'black');
    expect(endFieldsFromOpponent(/** @type {any} */ (black))).toEqual(
      gameEndFields(fools.value, 'white'),
    );
  });

  it('rejects an ended record without termination or result', () => {
    expect(() => endFieldsFromOpponent({ status: 'ended' })).toThrow(TypeError);
  });
});

describe('createRecordWriter', () => {
  const session = /** @type {any} */ ({ sub: ALICE });

  it.each([
    [
      'offerDraw',
      [{ pgn: '1. e4 e5', state: replayPGN('1. e4 e5').value }],
      {
        pgn: '1. e4 e5',
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
        status: 'drawOffered',
      },
    ],
    [
      'acceptDraw',
      [{ pgn: '1. e4 e5', state: replayPGN('1. e4 e5').value }],
      {
        pgn: '1. e4 e5',
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
        status: 'ended',
        termination: 'agreement',
        result: 'draw',
      },
    ],
    [
      'resign',
      [{ pgn: '1. e4 e5', state: replayPGN('1. e4 e5').value }],
      {
        pgn: '1. e4 e5',
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
        status: 'ended',
        termination: 'resignation',
        result: 'loss',
      },
    ],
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
        value: game({ status: 'drawOffered' }),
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
      [
        'NetworkError',
        200,
        new FetchRequestError(new Request('https://alice.pds.test/'), undefined, undefined, {
          cause: new TypeError('Failed to fetch'),
        }),
        {},
      ],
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
      await expect(writer.reject(theirs, 'illegalMove', 'Nf3 is not legal')).resolves.toEqual({
        ...written,
        value: rejection(theirs.uri, CID[2], { message: 'Nf3 is not legal' }),
      });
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

describe('createInvite', () => {
  const lexicons = new Lexicons(/** @type {any} */ ([strongRefLexicon, gameLexicon]));
  const NEW_URI = uri(ALICE, GAME, '3m2bbbbbbbb22');

  /** @param {Response | Error} [answer] what the PDS answers; defaults to a successful create */
  function writerAnswering(answer = Response.json({ uri: NEW_URI, cid: CID[0] })) {
    const fetchHandler = vi.fn(async function () {
      // The real OAuthSession.fetchHandler reads `this`, so it fails unless called on the session.
      if (this !== session) {
        throw new TypeError('fetchHandler called without its session');
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    });
    const session = { sub: ALICE, fetchHandler };
    const writer = createRecordWriter(/** @type {any} */ (session));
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

  it.each(TIME_CONTROLS)('saves the selected $id invite terms (#181)', async (control) => {
    const { writer, sent } = writerAnswering();
    const terms = challengeTerms({ ...defaultForm(), color: 'white', timeControl: control.id });
    const written = await writer.createInvite({ opponent: BOB, ...terms });
    if (control.id === 'none') {
      expect(sent().record).not.toHaveProperty('clock');
    } else {
      expect(sent().record.clock).toEqual({
        initialMs: control.initialSeconds * 1000,
        incrementMs: control.incrementSeconds * 1000,
        remainingMs: control.initialSeconds * 1000,
      });
    }
    expect(written.value).toEqual(sent().record);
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

  it('allows a timed game with no increment', async () => {
    const { writer } = writerAnswering();
    const { value } = await writer.createInvite(timed(60000, 0));
    expect(value.clock).toEqual({ initialMs: 60000, incrementMs: 0, remainingMs: 60000 });
  });

  // The messages show the check in checkTerms caught it, not the later lexicon check.
  const BAD_CLOCK = 'clock needs integer initialMs >= 1 and incrementMs >= 0';
  it.each([
    [
      'an opponent that is not a DID',
      { opponent: 'bob.bsky.social', color: 'white' },
      'opponent must be a DID, got bob.bsky.social',
    ],
    [
      'myself as the opponent',
      { opponent: ALICE, color: 'white' },
      'a game needs two different players',
    ],
    [
      'an unknown color',
      { opponent: BOB, color: 'random' },
      'color must be white or black, got random',
    ],
    ['no initial time', timed(0, 0), BAD_CLOCK],
    ['a fractional initial time', timed(1000.5, 0), BAD_CLOCK],
    ['a negative increment', timed(1000, -1), BAD_CLOCK],
    ['a fractional increment', timed(1000, 0.5), BAD_CLOCK],
    ['an unsafe initial time', timed(1e20, 0), BAD_CLOCK],
    ['an unsafe increment', timed(1000, 1e20), BAD_CLOCK],
  ])('refuses %s without writing', async (_name, invite, message) => {
    const { writer, fetchHandler } = writerAnswering();
    await expect(writer.createInvite(/** @type {any} */ (invite))).rejects.toMatchObject({
      code: 'InvalidRecord',
      message,
    });
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it.each([
    [
      'NetworkError',
      `Could not reach the PDS for ${ALICE}`,
      new FetchRequestError(new Request('https://alice.pds.test/'), undefined, undefined, {
        cause: new TypeError('Failed to fetch'),
      }),
    ],
    [
      'RateLimited',
      `The PDS for ${ALICE} is rate limiting requests`,
      Response.json({ error: 'RateLimitExceeded' }, { status: 429 }),
    ],
    [
      'HttpError',
      'com.atproto.repo.createRecord failed (400)',
      Response.json({ error: 'InvalidRequest' }, { status: 400 }),
    ],
    [
      'HttpError',
      'com.atproto.repo.createRecord failed (500)',
      Response.json({ error: 'InternalServerError' }, { status: 500 }),
    ],
  ])('rejects with %s when the PDS fails', async (code, message, answer) => {
    const { writer } = writerAnswering(answer);
    await expect(writer.createInvite({ opponent: BOB, color: 'white' })).rejects.toMatchObject({
      code,
      message,
    });
  });

  it('passes login errors through so the UI can ask the player to sign in again', async () => {
    const expired = Object.assign(new Error('Token refresh failed'), { name: 'TokenRefreshError' });
    const { writer } = writerAnswering(expired);
    await expect(writer.createInvite({ opponent: BOB, color: 'white' })).rejects.toBe(expired);
  });
});

describe('acceptInvite', () => {
  const lexicons = new Lexicons(/** @type {any} */ ([strongRefLexicon, gameLexicon]));
  // Bob invited Alice, the signed-in player. Her acceptance's key is one microsecond after the
  // invitation's, with a clock ID from Bob's DID (computed independently of records.js).
  const INVITATION_URI = uri(BOB, GAME, '3m2aaaaaaaa22');
  const ACCEPT_RKEY = '3m2aaaaaaabgb';
  const MY_ACCEPT = uri(ALICE, GAME, ACCEPT_RKEY);
  const invitation = (overrides = {}, record = {}) => ({
    uri: INVITATION_URI,
    cid: CID[0],
    value: game({ opponent: ALICE, color: 'white', ...overrides }),
    ...record,
  });
  const acceptance = (overrides = {}) =>
    game({
      opponent: BOB,
      color: 'black',
      challenge: { uri: INVITATION_URI, cid: CID[0] },
      ...overrides,
    });

  /**
   * A session whose PDS holds Alice's game records by record key, starting with `mine`.
   * createRecord refuses a key that is taken. `beforeCreate` runs first, e.g. to let another tab
   * win the race; `loseResponse` stores the record but fails the request.
   */
  function pds({ mine = {}, beforeCreate = () => {}, loseResponse = false } = {}) {
    const records = new Map(Object.entries(mine));
    const fetchHandler = vi.fn(async function (path, init = {}) {
      // The real OAuthSession.fetchHandler reads `this`, so it fails unless called on the session.
      if (this !== session) {
        throw new TypeError('fetchHandler called without its session');
      }
      const url = new URL(path, 'https://alice.pds.test');
      if (url.pathname === '/xrpc/com.atproto.repo.getRecord') {
        const { repo, collection, rkey } = Object.fromEntries(url.searchParams);
        const value = repo === ALICE && collection === GAME ? records.get(rkey) : undefined;
        return value
          ? Response.json({ uri: uri(ALICE, GAME, rkey), cid: CID[2], value })
          : Response.json({ error: 'RecordNotFound' }, { status: 400 });
      }
      const { repo, collection, rkey, record } = JSON.parse(init.body);
      beforeCreate(records);
      if (repo !== ALICE || collection !== GAME) {
        return Response.json({ error: 'InvalidRequest' }, { status: 400 });
      }
      if (records.has(rkey)) {
        // What the PDS answers when the key is taken: its MST refuses the write.
        return Response.json({ error: 'InternalServerError' }, { status: 500 });
      }
      records.set(rkey, record);
      if (loseResponse) {
        throw new FetchRequestError(new Request(url), undefined, undefined, {
          cause: new TypeError('Failed to fetch'),
        });
      }
      return Response.json({ uri: uri(ALICE, GAME, rkey), cid: CID[1] });
    });
    const session = { sub: ALICE, fetchHandler };
    const writer = createRecordWriter(/** @type {any} */ (session));
    const writes = () =>
      fetchHandler.mock.calls.filter(([path]) => path === '/xrpc/com.atproto.repo.createRecord');
    const sent = () => JSON.parse(writes()[0][1].body);
    return { writer, fetchHandler, records, writes, sent };
  }

  it('writes my side of the game at its acceptance key, pointing at the invitation', async () => {
    const { writer, sent } = pds();
    const written = await writer.acceptInvite(invitation());

    expect(written).toEqual({ uri: MY_ACCEPT, cid: CID[1], value: sent().record });
    expect(sent()).toMatchObject({ repo: ALICE, collection: GAME, rkey: ACCEPT_RKEY });
    expect(written.value).toEqual({
      $type: GAME,
      opponent: BOB,
      color: 'black',
      pgn: '',
      fen: START_FEN,
      status: 'active',
      challenge: { uri: INVITATION_URI, cid: CID[0] },
    });
    expect(() => lexicons.assertValidRecord(GAME, written.value)).not.toThrow();
  });

  it('gives two challengers whose invitations share a key different acceptance keys', async () => {
    const { writer, records } = pds();
    const fromBob = await writer.acceptInvite(invitation());
    const fromCarol = await writer.acceptInvite(
      invitation({}, { uri: uri(CAROL, GAME, '3m2aaaaaaaa22') }),
    );
    expect(fromBob.uri).toBe(MY_ACCEPT);
    expect(fromCarol.uri).toBe(uri(ALICE, GAME, '3m2aaaaaaabph'));
    expect(records.size).toBe(2);
  });

  it.each(['3m2aaaaaaaa22', '3m2aaaaaaaazz', '3m2zzzzzzzzzz', '2222222222222'])(
    'puts the acceptance of %s in a valid key that sorts after it',
    async (inviteKey) => {
      const { writer, sent } = pds();
      await writer.acceptInvite(invitation({}, { uri: uri(BOB, GAME, inviteKey) }));
      expect(sent().rkey).toMatch(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/);
      expect(sent().rkey > inviteKey).toBe(true);
    },
  );

  it.each(TIME_CONTROLS)(
    'accepts $id with the same initial time and increment (#181)',
    async (control) => {
      const { writer } = pds();
      const terms = challengeTerms({ ...defaultForm(), color: 'white', timeControl: control.id });
      const clock = terms.clock && { ...terms.clock, remainingMs: terms.clock.initialMs };
      const invite = invitation(clock ? { clock } : {});
      const { value } = await writer.acceptInvite(invite);
      const now = Date.parse('2026-12-08T12:00:00Z');
      if (control.id === 'none') {
        expect(value).not.toHaveProperty('clock');
        expect(clockState(value, invite.value, now + 86400000)).toBeNull();
        expect(nextClock(value, invite.value, now)).toBeUndefined();
      } else {
        expect(value.clock).toEqual(clock);
        const { initialMs, incrementMs } = clock;
        expect(clockState(value, invite.value, now)).toEqual({
          white: initialMs,
          black: initialMs,
          running: null,
          flagged: null,
        });
        // White's first move starts play; Black spends five seconds before replying.
        const whiteMove = {
          ...invite.value,
          fen: AFTER_E4,
          clock: nextClock(invite.value, value, now),
        };
        expect(whiteMove.clock.remainingMs).toBe(initialMs + incrementMs);
        const blackMove = nextClock(value, whiteMove, now + 5000);
        expect(blackMove.remainingMs).toBe(initialMs - 5000 + incrementMs);
        expect(clockState(value, whiteMove, now + 5000)).toEqual(
          clockState(whiteMove, value, now + 5000),
        );
      }
    },
  );

  it("copies the invitation's clock settings with the full time left", async () => {
    const { writer } = pds();
    const clock = {
      initialMs: 300000,
      incrementMs: 2000,
      remainingMs: 1,
      movedAt: '2026-12-02T10:00:00.000Z',
    };
    const { value } = await writer.acceptInvite(invitation({ color: 'black', clock }));
    expect(value.color).toBe('white');
    expect(value.clock).toEqual({ initialMs: 300000, incrementMs: 2000, remainingMs: 300000 });
    expect(() => lexicons.assertValidRecord(GAME, value)).not.toThrow();
  });

  it.each([
    ['an invitation to someone else', invitation({ opponent: CAROL })],
    ['an acceptance', invitation({ challenge: { uri: uri(CAROL, GAME, 'x'), cid: CID[3] } })],
    ['a game with moves', invitation({ pgn: '1. e4' })],
    ['a game not at the start position', invitation({ fen: AFTER_E4 })],
    ['a draw offer', invitation({ status: 'drawOffered' })],
    ['an ended game', invitation({ status: 'ended', termination: 'resignation', result: 'win' })],
    ['an invitation from my own repo', invitation({}, { uri: uri(ALICE, GAME, '3m2aaaaaaaa22') })],
    ['a record without a CID', invitation({}, { cid: undefined })],
    ['an unknown color', invitation({ color: 'random' })],
    ['a bad clock', invitation({ clock: { initialMs: 0, incrementMs: 0, remainingMs: 0 } })],
    ['a clock the lexicon rejects', invitation({ clock: { initialMs: 1000, incrementMs: 0 } })],
    ['an invalid CID', invitation({}, { cid: 'abc' })],
    [
      'a malformed challenger DID',
      invitation({}, { uri: 'at://did:plc:bob:/app.knightsky.game/3m2aaaaaaaa22' }),
    ],
  ])('refuses %s without writing', async (_name, record) => {
    const { writer, records } = pds();
    await expect(writer.acceptInvite(/** @type {any} */ (record))).rejects.toMatchObject({
      code: 'InvalidRecord',
    });
    expect(records.size).toBe(0);
  });

  it.each([
    ['a record that is not a game', invitation({}, { uri: uri(BOB, REJECT, '3m2aaaaaaaa22') })],
    ['a record key that is not a TID', invitation({}, { uri: uri(BOB, GAME, 'self') })],
    ['the last possible record key', invitation({}, { uri: uri(BOB, GAME, 'jzzzzzzzzzzzz') })],
    ['nothing', undefined],
  ])('refuses %s without touching my repo', async (_name, record) => {
    const { writer, fetchHandler } = pds();
    await expect(writer.acceptInvite(/** @type {any} */ (record))).rejects.toMatchObject({
      code: 'InvalidRecord',
    });
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it.each([
    ['has moves', invitation({ pgn: '1. e4', fen: AFTER_E4 })],
    ['has ended', invitation({ status: 'ended', termination: 'resignation', result: 'win' })],
  ])('returns my existing acceptance once the game %s', async (_name, record) => {
    const { writer, writes } = pds({ mine: { [ACCEPT_RKEY]: acceptance() } });
    await expect(writer.acceptInvite(record)).resolves.toEqual({
      uri: MY_ACCEPT,
      cid: CID[2],
      value: acceptance(),
    });
    expect(writes()).toEqual([]);
  });

  it('returns my existing acceptance even if I ended that game', async () => {
    const ended = acceptance({ status: 'ended', termination: 'resignation', result: 'loss' });
    const { writer, writes } = pds({ mine: { [ACCEPT_RKEY]: ended } });
    await expect(writer.acceptInvite(invitation())).resolves.toMatchObject({ value: ended });
    expect(writes()).toEqual([]);
  });

  it('never overwrites a record of mine at that key that is not this acceptance', async () => {
    const other = game({ opponent: CAROL });
    const { writer, records } = pds({ mine: { [ACCEPT_RKEY]: other } });
    await expect(writer.acceptInvite(invitation())).rejects.toMatchObject({ code: 'HttpError' });
    expect(records.get(ACCEPT_RKEY)).toBe(other);
  });

  it.each([
    ['names another opponent', acceptance({ opponent: CAROL })],
    ['fails the lexicon', acceptance({ clock: { initialMs: 1000, incrementMs: 0 } })],
  ])(
    'does not return a record at that key that points at this invitation but %s',
    async (_name, mine) => {
      const { writer, records } = pds({ mine: { [ACCEPT_RKEY]: mine } });
      await expect(writer.acceptInvite(invitation())).rejects.toMatchObject({ code: 'HttpError' });
      expect(records.get(ACCEPT_RKEY)).toBe(mine);
    },
  );

  it("keeps the lexicon's reason when the acceptance it would write is invalid", async () => {
    const { writer, records } = pds();
    const error = await writer.acceptInvite(invitation({}, { cid: 'abc' })).catch((e) => e);
    expect(error).toMatchObject({
      code: 'InvalidRecord',
      message: `record does not match the ${GAME} lexicon`,
    });
    expect(error.cause).toBeInstanceOf(ValidationError);
    expect(records.size).toBe(0);
  });

  it('returns the acceptance another tab wrote first', async () => {
    const { writer, records } = pds({
      beforeCreate: (store) => store.set(ACCEPT_RKEY, acceptance()),
    });
    await expect(writer.acceptInvite(invitation())).resolves.toMatchObject({ uri: MY_ACCEPT });
    expect(records.size).toBe(1);
  });

  it('accepts several invitations as separate games', async () => {
    const { writer, records } = pds();
    const fromBob = invitation({}, { uri: uri(BOB, GAME, '3m2bbbbbbbb22') });
    const alsoFromBob = invitation({}, { uri: uri(BOB, GAME, '3m2cccccccc22') });
    const fromCarol = invitation({}, { uri: uri(CAROL, GAME, '3m2dddddddd22') });
    const accepted = [];
    for (const record of [fromBob, alsoFromBob, fromCarol]) {
      accepted.push(await writer.acceptInvite(record));
    }

    expect(accepted.map((a) => a.uri)).toEqual([
      uri(ALICE, GAME, '3m2bbbbbbbcgb'),
      uri(ALICE, GAME, '3m2cccccccdgb'),
      uri(ALICE, GAME, '3m2dddddddeph'),
    ]);
    expect(accepted.map((a) => [a.value.opponent, a.value.challenge.uri])).toEqual([
      [BOB, fromBob.uri],
      [BOB, alsoFromBob.uri],
      [CAROL, fromCarol.uri],
    ]);
    expect(records.size).toBe(3);
  });

  it('ends with one acceptance when called twice at once', async () => {
    const { writer, records } = pds();
    const [first, second] = await Promise.all([
      writer.acceptInvite(invitation()),
      writer.acceptInvite(invitation()),
    ]);
    expect(records.size).toBe(1);
    expect(second.uri).toBe(first.uri);
  });

  it('returns the acceptance when the write succeeded but its response was lost', async () => {
    const { writer, records } = pds({ loseResponse: true });
    await expect(writer.acceptInvite(invitation())).resolves.toMatchObject({ uri: MY_ACCEPT });
    expect(records.size).toBe(1);
  });

  it('reports the failed write, not the failed re-check, when both fail', async () => {
    const { writer, fetchHandler } = pds();
    fetchHandler
      .mockResolvedValueOnce(Response.json({ error: 'RecordNotFound' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }));
    await expect(writer.acceptInvite(invitation())).rejects.toMatchObject({
      code: 'HttpError',
      status: 500,
    });
  });

  it('writes nothing when it cannot check for an existing acceptance', async () => {
    const { writer, fetchHandler, writes } = pds();
    fetchHandler.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    await expect(writer.acceptInvite(invitation())).rejects.toMatchObject({ code: 'RateLimited' });
    expect(writes()).toEqual([]);
  });
});

describe('cancelInvite (#225)', () => {
  // Bob's acceptance of MY_RECORD goes here: one microsecond after it, with a clock ID from Alice's
  // DID (computed independently of records.js).
  const BOB_KEY = '3m2aaaaaaabpd';
  const bobAccepts = (overrides = {}) =>
    game({
      opponent: ALICE,
      color: 'black',
      challenge: { uri: GAME_URI, cid: CID[0] },
      ...overrides,
    });
  afterEach(() => vi.unstubAllGlobals());

  /** Alice's session, whose PDS answers with `respond`, and a network serving Bob's repo. */
  function setup(respond = () => Response.json({})) {
    const network = fakeNetwork();
    vi.stubGlobal('fetch', network.fetch);
    const fetchHandler = vi.fn(async (_path, _init) => respond());
    const writer = createRecordWriter(/** @type {any} */ ({ sub: ALICE, fetchHandler }));
    return { writer, network, fetchHandler };
  }

  it('deletes my record if it is still the version I know, after checking for an acceptance', async () => {
    const { writer, network, fetchHandler } = setup();
    await writer.cancelInvite(MY_RECORD);

    const [read] = network.calls('getRecord');
    expect(read.origin).toBe('https://bob.pds.test');
    expect(read.searchParams.get('rkey')).toBe(BOB_KEY);
    expect(fetchHandler).toHaveBeenCalledTimes(1);
    const [path, init] = fetchHandler.mock.calls[0];
    expect(path).toBe('/xrpc/com.atproto.repo.deleteRecord');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      repo: ALICE,
      collection: GAME,
      rkey: '3m2aaaaaaaa22',
      swapRecord: CID[0],
    });
  });

  it('deletes nothing once the opponent has accepted', async () => {
    const { writer, network, fetchHandler } = setup();
    network.put(BOB, GAME, BOB_KEY, CID[1], bobAccepts());
    await expect(writer.cancelInvite(MY_RECORD)).rejects.toMatchObject({ code: 'AlreadyAccepted' });
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it('ignores a record at the acceptance key that accepts another invitation', async () => {
    const { writer, network, fetchHandler } = setup();
    const challenge = { uri: uri(ALICE, GAME, '3m2bbbbbbbb22'), cid: CID[0] };
    network.put(BOB, GAME, BOB_KEY, CID[1], bobAccepts({ challenge }));
    await writer.cancelInvite(MY_RECORD);
    expect(fetchHandler).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the server fails', () => Response.json({}, { status: 500 }), 'HttpError'],
    ['the server is unreachable', () => Promise.reject(new TypeError('offline')), 'NetworkError'],
  ])("deletes nothing when the opponent's repo can't be read: %s", async (_name, fail, code) => {
    const { writer, network, fetchHandler } = setup();
    network.failAlways(fail, (url) => url.origin === 'https://bob.pds.test');
    await expect(writer.cancelInvite(MY_RECORD)).rejects.toMatchObject({ code });
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it.each([
    ["the opponent's record", { uri: uri(BOB, GAME, '3m2aaaaaaaa22') }, 'NotMyRecord'],
    ['a reject record', { uri: uri(ALICE, REJECT, '3m2aaaaaaaa22') }, 'NotMyRecord'],
    ['my acceptance', { value: bobAccepts({ opponent: BOB }) }, 'InvalidRecord'],
    ['a game with moves', { value: game({ pgn: '1. e4', fen: AFTER_E4 }) }, 'InvalidRecord'],
    ['an ended game', { value: game({ status: 'ended' }) }, 'InvalidRecord'],
  ])('refuses %s without any request', async (_name, changes, code) => {
    const { writer, network, fetchHandler } = setup();
    await expect(writer.cancelInvite({ ...MY_RECORD, ...changes })).rejects.toMatchObject({ code });
    expect(network.fetch).not.toHaveBeenCalled();
    expect(fetchHandler).not.toHaveBeenCalled();
  });

  it('rejects with StaleRecord when my record changed since I read it', async () => {
    const { writer } = setup(() => Response.json({ error: 'InvalidSwap' }, { status: 400 }));
    await expect(writer.cancelInvite(MY_RECORD)).rejects.toMatchObject({
      code: 'StaleRecord',
      uri: GAME_URI,
      cid: CID[0],
    });
  });
});
