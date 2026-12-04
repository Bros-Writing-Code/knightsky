import { describe, expect, it, vi } from 'vitest';
import { appendMove, createGame, replayPGN } from '../../engine/index.js';
import {
  createRecordWriter,
  drawState,
  endFieldsFromOpponent,
  gameEndFields,
  inviteLink,
  parseInviteLink,
} from '../records.js';
import { ALICE, BOB, CID, GAME, REJECT, game, uri } from './fakes.js';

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

  it.each(['createInvite', 'acceptInvite', 'updateGame', 'reject'])(
    '%s rejects with NotImplemented until it is built',
    async (name) => {
      await expect(createRecordWriter(session)[name]()).rejects.toMatchObject({
        code: 'NotImplemented',
      });
    },
  );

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
