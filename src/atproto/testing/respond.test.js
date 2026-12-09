import { describe, expect, it } from 'vitest';
import { GameStatetoFEN, replayPGN } from '../../engine/index.js';
import { respondToOpponent } from '../respond.js';
import { ALICE, BOB, GAME, game, uri } from './fakes.js';

/** The FEN after `pgn`, as an honest record would store it. */
const fenAfter = (pgn) => GameStatetoFEN(/** @type {any} */ (replayPGN(pgn)).value);
/** My record (Alice) and the opponent's (Bob), each a FetchedRecord. */
const mine = (changes) => ({
  uri: uri(ALICE, GAME, '3kaaaaaaaaaa2'),
  cid: 'a',
  value: game(changes),
});
const theirs = (pgn, changes = {}) => ({
  uri: uri(BOB, GAME, '3kaaaaaaaaab2'),
  cid: 'b',
  value: game({ opponent: ALICE, pgn, fen: fenAfter(pgn), status: 'active', ...changes }),
});
const white = (pgn, changes = {}) => mine({ color: 'white', opponent: BOB, pgn, ...changes });
const black = (pgn, changes = {}) => mine({ color: 'black', opponent: BOB, pgn, ...changes });

describe('respondToOpponent (#116, #118)', () => {
  it('does nothing without an opponent record or after my game ended', () => {
    expect(respondToOpponent(white('1. e4'), null)).toEqual({ type: 'none' });
    const over = white('1. e4', { status: 'ended', termination: 'resignation', result: 'win' });
    expect(respondToOpponent(over, theirs('1. e4 e5'))).toEqual({ type: 'none' });
  });

  it('accepts a valid new move', () => {
    expect(respondToOpponent(white('1. e4'), theirs('1. e4 e5', { color: 'black' }))).toMatchObject(
      {
        type: 'move',
        uci: 'e7e5',
        san: 'e5',
        pgn: '1. e4 e5',
        drawOffered: false,
        end: null,
      },
    );
  });

  it('flags a draw offered with the move', () => {
    const reply = theirs('1. e4 e5', { color: 'black', status: 'drawOffered' });
    expect(respondToOpponent(white('1. e4'), reply)).toMatchObject({
      type: 'move',
      drawOffered: true,
    });
  });

  it('returns the end fields when their move ends the game', () => {
    const mate = theirs('1. f3 e5 2. g4 Qh4#', {
      color: 'black',
      status: 'ended',
      termination: 'checkmate',
      result: 'win',
    });
    expect(respondToOpponent(white('1. f3 e5 2. g4'), mate)).toMatchObject({
      type: 'move',
      san: 'Qh4#',
      end: { status: 'ended', termination: 'checkmate', result: 'loss' },
    });
  });

  it('rejects a move made for my side', () => {
    // I'm black and White played 1. e4; their record adds a black move.
    expect(respondToOpponent(black('1. e4'), theirs('1. e4 e5'))).toMatchObject({
      type: 'reject',
      reason: 'wrongTurn',
    });
  });

  it('rejects a FEN that does not match the moves', () => {
    const lying = theirs('1. e4 e5', { color: 'black', fen: fenAfter('1. e4 c5') });
    expect(respondToOpponent(white('1. e4'), lying)).toMatchObject({ reason: 'badFEN' });
  });

  it('rejects rewritten history, extra moves and illegal moves', () => {
    expect(
      respondToOpponent(white('1. e4 e5 2. Nf3'), theirs('1. d4 e5 2. Nf3 Nc6')),
    ).toMatchObject({
      reason: 'badPrev',
    });
    expect(respondToOpponent(white('1. e4'), theirs('1. e4 e5 2. Nf3'))).toMatchObject({
      reason: 'badPrev',
    });
    const illegal = { ...theirs('1. e4'), value: { ...theirs('1. e4').value, pgn: '1. e4 e4' } };
    expect(respondToOpponent(white('1. e4'), illegal)).toMatchObject({ reason: 'illegalMove' });
  });

  it('waits on a record one move behind mine, as while they have not replied yet', () => {
    // I played 2. Nf3; their record still ends at 1... e5 (e.g. after a reload).
    expect(
      respondToOpponent(white('1. e4 e5 2. Nf3'), theirs('1. e4 e5', { color: 'black' })),
    ).toEqual({ type: 'none' });
    expect(respondToOpponent(black('1. e4 e5'), theirs('1. e4', { color: 'white' }))).toEqual({
      type: 'none',
    });
    // Their draw offer from before my move was declined by that move.
    const offerBehind = theirs('1. e4 e5', { color: 'black', status: 'drawOffered' });
    expect(respondToOpponent(white('1. e4 e5 2. Nf3'), offerBehind)).toEqual({ type: 'none' });
    // Also when my last move ended the game but my record doesn't say so yet.
    expect(
      respondToOpponent(black('1. f3 e5 2. g4 Qh4#'), theirs('1. f3 e5 2. g4', { color: 'white' })),
    ).toEqual({ type: 'none' });
    // An ended record must include my last move, so one a move behind is still rejected.
    const endedBehind = theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'resignation',
      result: 'loss',
    });
    expect(respondToOpponent(white('1. e4 e5 2. Nf3'), endedBehind)).toMatchObject({
      reason: 'badPrev',
    });
    // Two moves behind is still a changed history.
    expect(
      respondToOpponent(white('1. e4 e5 2. Nf3'), theirs('1. e4', { color: 'black' })),
    ).toMatchObject({ reason: 'badPrev' });
  });

  it('a claimed checkmate must match the board', () => {
    const fake = theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'checkmate',
      result: 'win',
    });
    expect(respondToOpponent(white('1. e4'), fake)).toMatchObject({ reason: 'illegalMove' });
  });

  it('shows a standing draw offer made without a move', () => {
    const offer = theirs('1. e4 e5', { color: 'black', status: 'drawOffered' });
    expect(respondToOpponent(white('1. e4 e5'), offer)).toEqual({ type: 'drawOffered' });
  });

  it('ends the game when they accept my standing offer, and rejects an invented agreement', () => {
    const agreed = theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'agreement',
      result: 'draw',
    });
    expect(respondToOpponent(white('1. e4 e5', { status: 'drawOffered' }), agreed)).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'agreement', result: 'draw' },
    });
    expect(respondToOpponent(white('1. e4 e5'), agreed)).toMatchObject({ reason: 'noDrawOffer' });
  });

  it('ends the game on their resignation, and rejects a "resignation" they claim to win', () => {
    const resigned = (result) =>
      theirs('1. e4 e5', { color: 'black', status: 'ended', termination: 'resignation', result });
    expect(respondToOpponent(white('1. e4 e5'), resigned('loss'))).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'resignation', result: 'win' },
    });
    expect(respondToOpponent(white('1. e4 e5'), resigned('win'))).toMatchObject({
      reason: 'illegalMove',
    });
  });

  it('accepts a resignation that comes with their move (resigning on my turn)', () => {
    // They played 1... e5, then resigned before I replied: my record has no e5 yet.
    const resigned = (result) =>
      theirs('1. e4 e5', { color: 'black', status: 'ended', termination: 'resignation', result });
    expect(respondToOpponent(white('1. e4'), resigned('loss'))).toMatchObject({
      type: 'move',
      san: 'e5',
      pgn: '1. e4 e5',
      end: { status: 'ended', termination: 'resignation', result: 'win' },
    });
    expect(respondToOpponent(white('1. e4'), resigned('win'))).toMatchObject({
      type: 'reject',
      reason: 'illegalMove',
    });
  });

  it('accepts a draw acceptance or resignation that brings their record up to my last move', () => {
    // I moved 2. Nf3 and offered a draw; it's their turn. acceptDraw() and resign() write my
    // latest move into their record, so both records hold the same game.
    const offered = white('1. e4 e5 2. Nf3', { status: 'drawOffered' });
    const ended = (pgn, termination, result) =>
      theirs(pgn, { color: 'black', status: 'ended', termination, result });
    expect(respondToOpponent(offered, ended('1. e4 e5 2. Nf3', 'agreement', 'draw'))).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'agreement', result: 'draw' },
    });
    expect(respondToOpponent(offered, ended('1. e4 e5 2. Nf3', 'resignation', 'loss'))).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'resignation', result: 'win' },
    });
    // A record that leaves out my last move looks like a changed move, so it's rejected.
    expect(respondToOpponent(offered, ended('1. e4 e5', 'agreement', 'draw'))).toMatchObject({
      reason: 'badPrev',
    });
  });

  it('confirms a game end already on the board (I made the last move)', () => {
    // I'm black and mated White; their record marks the game ended.
    const mate = '1. f3 e5 2. g4 Qh4#';
    const lost = theirs(mate, {
      color: 'white',
      status: 'ended',
      termination: 'checkmate',
      result: 'loss',
    });
    expect(respondToOpponent(black(mate), lost)).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'checkmate', result: 'win' },
    });
  });

  it('rejects an ended record without a termination or result instead of crashing', () => {
    for (const missing of [{ termination: 'resignation' }, { result: 'loss' }, {}]) {
      const ended = theirs('1. e4 e5', { color: 'black', status: 'ended', ...missing });
      expect(respondToOpponent(white('1. e4 e5'), ended)).toMatchObject({ reason: 'illegalMove' });
      // The same with a new move: I'm white after 1. e4, and they ended the game with 1... e5.
      expect(respondToOpponent(white('1. e4'), ended)).toMatchObject({ reason: 'illegalMove' });
    }
  });

  it('rejects a draw-rule claim the board does not show', () => {
    for (const termination of ['fiftyMoveRule', 'threefoldRepetition', 'insufficientMaterial']) {
      const claim = theirs('1. e4 e5', {
        color: 'black',
        status: 'ended',
        termination,
        result: 'draw',
      });
      expect(respondToOpponent(white('1. e4 e5'), claim)).toMatchObject({ reason: 'illegalMove' });
    }
  });

  it('confirms a draw rule that is on the board', () => {
    // Both sides shuffle knights back and forth: the start position appears a third time.
    const repeated = '1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8';
    const claim = theirs(repeated, {
      color: 'black',
      status: 'ended',
      termination: 'threefoldRepetition',
      result: 'draw',
    });
    expect(respondToOpponent(white(repeated), claim)).toEqual({
      type: 'end',
      fields: { status: 'ended', termination: 'threefoldRepetition', result: 'draw' },
    });
  });

  it('leaves endings it cannot check to the caller', () => {
    const future = theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'abandoned',
      result: 'loss',
    });
    expect(respondToOpponent(white('1. e4 e5'), future)).toEqual({ type: 'none' });
  });
});

describe('respondToOpponent: timeout claims (#178)', () => {
  const START = Date.parse('2026-12-08T12:00:00.000Z');
  const at = (seconds) => new Date(START + seconds * 1000).toISOString();
  /** 1+0: 60 s each, no increment. */
  const clock = (movedAt, remainingMs = 60000) => ({
    initialMs: 60000,
    incrementMs: 0,
    remainingMs,
    ...(movedAt && { movedAt }),
  });
  // I'm White: I played 1. e4 at 0 s, they replied 1... e5 at 10 s with 50 s left, so my clock
  // runs from 10 s and my 60 s run out at 70 s (72 s with the tolerance).
  const me = white('1. e4', { clock: clock(at(0)) });
  const claim = (result, changes = {}) =>
    theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'timeout',
      result,
      clock: clock(at(10), 50000),
      ...changes,
    });
  const timeout = (result) => ({ status: 'ended', termination: 'timeout', result });

  it('confirms a true claim that I ran out of time', () => {
    expect(respondToOpponent(me, claim('win'), START + 73000)).toMatchObject({
      type: 'move',
      san: 'e5',
      end: timeout('loss'),
    });
  });

  it('rejects a false claim, or one inside the 2 s tolerance, with badClock', () => {
    for (const seconds of [30, 71]) {
      expect(respondToOpponent(me, claim('win'), START + seconds * 1000)).toMatchObject({
        type: 'reject',
        reason: 'badClock',
      });
    }
  });

  it('checks a claim with the same moves as mine (I offered a draw on my turn)', () => {
    const offered = white('1. e4 e5', { status: 'drawOffered', clock: clock(at(0)) });
    expect(respondToOpponent(offered, claim('win'), START + 73000)).toEqual({
      type: 'end',
      fields: timeout('loss'),
    });
    expect(respondToOpponent(offered, claim('win'), START + 30000)).toMatchObject({
      reason: 'badClock',
    });
  });

  it('rejects a claim whose FEN does not match its moves (to fake whose turn it is)', () => {
    // I played 2. Nf3 at 20 s, so it's their turn. Their claim keeps the moves but says White
    // (me) is to move, which would run my clock from their 1... e5 at 10 s.
    const mine = white('1. e4 e5 2. Nf3', { clock: clock(at(20), 50000) });
    const fen = fenAfter('1. e4 e5 2. Nf3').replace(' b ', ' w ').replace(/ 2$/, ' 3');
    const tampered = claim('win', { pgn: '1. e4 e5 2. Nf3', fen });
    expect(respondToOpponent(mine, tampered, START + 70000)).toMatchObject({ reason: 'badFEN' });
  });

  it('rejects a claim whose last move is dated before mine', () => {
    // Backdating their movedAt would start my clock early.
    const late = white('1. e4', { clock: clock(at(100)) });
    expect(
      respondToOpponent(late, claim('win', { clock: clock(at(10), 50000) }), START + 175000),
    ).toMatchObject({ reason: 'badClock' });
  });

  it('accepts their own loss on time without checking the clock, like a resignation', () => {
    // They ran out on their turn and their record brings in my last move.
    const mine = white('1. e4 e5 2. Nf3', { clock: clock(at(20), 50000) });
    const conceded = claim('loss', { pgn: '1. e4 e5 2. Nf3', fen: fenAfter('1. e4 e5 2. Nf3') });
    expect(respondToOpponent(mine, conceded, START + 21000)).toEqual({
      type: 'end',
      fields: timeout('win'),
    });
  });

  it('rejects a timeout in an untimed game, and a draw on time', () => {
    expect(
      respondToOpponent(white('1. e4'), claim('win', { clock: undefined }), START + 73000),
    ).toMatchObject({ reason: 'badClock' });
    expect(respondToOpponent(me, claim('draw'), START + 73000)).toMatchObject({
      reason: 'illegalMove',
    });
  });
});
