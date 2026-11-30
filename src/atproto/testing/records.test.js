import { describe, expect, it, vi } from 'vitest';
import { appendMove, createGame, replayPGN } from '../../engine/index.js';
import { createRecordWriter, gameEndFields, inviteLink, parseInviteLink } from '../records.js';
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
