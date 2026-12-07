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

  it('leaves endings it cannot check, like a timeout, to the caller', () => {
    const timeout = theirs('1. e4 e5', {
      color: 'black',
      status: 'ended',
      termination: 'timeout',
      result: 'loss',
    });
    expect(respondToOpponent(white('1. e4 e5'), timeout)).toEqual({ type: 'none' });
  });
});
