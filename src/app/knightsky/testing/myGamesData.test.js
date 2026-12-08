import { describe, expect, it } from 'vitest';
import { gameCards } from '../myGamesData.js';

const game = {
  gameId: 'at://did:plc:me/app.knightsky.game/example',
  opponentDid: 'did:plc:them',
  myColor: 'black',
  pgn: '1. e4',
  phase: 'myTurn',
  timeControl: null,
};

describe('gameCards', () => {
  it('uses the actual position, turn, opponent and game link', () => {
    const opponents = new Map([[game.opponentDid, { name: 'Opponent', handle: 'them.test' }]]);
    const { correspondence } = gameCards([game], opponents);
    expect(correspondence[0]).toMatchObject({
      opponent: { name: 'Opponent', handle: 'them.test' },
      yourColor: 'black',
      yourTurn: true,
      lastMove: ['e2', 'e4'],
      msLeft: null,
      href: `../play.html?game=${encodeURIComponent(game.gameId)}`,
    });
    expect(correspondence[0].fen.split(' ')[1]).toBe('b');
  });

  it('classifies timed games with remaining times supplied separately by the store', () => {
    const { live, correspondence } = gameCards(
      [{ ...game, timeControl: { initialMs: 300000, incrementMs: 3000 } }],
      new Map(),
    );
    expect(correspondence).toEqual([]);
    expect(live[0]).toMatchObject({
      control: '5 min + 3 sec',
      yourClockMs: null,
      theirClockMs: null,
    });
  });

  it('excludes ended games and invalid PGN', () => {
    expect(
      gameCards(
        [
          { ...game, phase: 'ended' },
          { ...game, pgn: '1. e5' },
        ],
        new Map(),
      ),
    ).toEqual({ live: [], correspondence: [] });
  });

  it('labels pending invitations without claiming it is either player’s turn', () => {
    const { correspondence } = gameCards([{ ...game, phase: 'waiting', pgn: '' }], new Map());
    expect(correspondence[0]).toMatchObject({ phaseLabel: 'Awaiting acceptance', yourTurn: false });
  });
});
