import { describe, expect, it } from 'vitest';
import { TIME_CONTROLS, timeControl } from '../../chessground-demo/timeControl.js';
import {
  challengeTerms,
  defaultForm,
  firstName,
  matchingPlayers,
  normalizeHandle,
  opponentOptions,
  paceLabel,
  recentOpponentDids,
  updateForm,
} from '../challengeModel.js';

/** @param {Partial<ReturnType<typeof defaultForm>>} changes */
const form = (changes = {}) => ({ ...defaultForm(), ...changes });

describe('challengeTerms', () => {
  it('defaults to the bot page’s time control', () => {
    expect(defaultForm()).toEqual({ color: 'random', timeControl: timeControl(undefined).id });
    expect(defaultForm().timeControl).toBe('10+0');
  });

  it.each([
    ['1+0', 60000, 0],
    ['3+0', 180000, 0],
    ['3+2', 180000, 2000],
    ['5+0', 300000, 0],
    ['10+0', 600000, 0],
    ['15+10', 900000, 10000],
  ])('sends %s in milliseconds', (id, initialMs, incrementMs) => {
    expect(challengeTerms(form({ color: 'white', timeControl: id }))).toEqual({
      ok: true,
      color: 'white',
      clock: { initialMs, incrementMs },
    });
  });

  it('omits the clock for No clock, so Infinity never enters a record', () => {
    expect(challengeTerms(form({ color: 'black', timeControl: 'none' }))).toEqual({
      ok: true,
      color: 'black',
    });
  });

  it('refuses an unknown control instead of silently sending different terms', () => {
    expect(challengeTerms(form({ timeControl: 'invalid' }))).toEqual({
      ok: false,
      error: 'Choose a time control.',
    });
  });

  it('picks the color for Random', () => {
    expect(challengeTerms(form(), () => 0.2)).toMatchObject({ color: 'white' });
    expect(challengeTerms(form(), () => 0.7)).toMatchObject({ color: 'black' });
  });
});

describe('labels', () => {
  it.each(TIME_CONTROLS)('uses the shared label for $id', ({ id, label }) => {
    expect(paceLabel(form({ timeControl: id }))).toBe(label);
  });

  it('takes the first name', () => {
    expect(firstName('Ana Ruiz')).toBe('Ana');
    expect(firstName('@lena.dev')).toBe('@lena.dev');
  });
});

describe('opponents', () => {
  const players = [
    { did: 'did:plc:ana', handle: 'anaruiz.bsky.social', name: 'Ana Ruiz' },
    { did: 'did:plc:theo', handle: 'theopark.bsky.social', name: 'Theo Park' },
  ];

  it('normalizes a typed handle', () => {
    expect(normalizeHandle('  @Alice.BSKY.social ')).toBe('alice.bsky.social');
  });

  it('matches by name or handle, ignoring a leading @', () => {
    expect(matchingPlayers(players, '')).toEqual(players);
    expect(matchingPlayers(players, 'park')).toEqual([players[1]]);
    expect(matchingPlayers(players, '@anaruiz')).toEqual([players[0]]);
    expect(matchingPlayers(players, 'nobody')).toEqual([]);
  });

  it('lists recent opponents latest first, once each, without me', () => {
    const games = ['did:a', 'did:b', 'did:me', 'did:a', 'did:c'].map((opponentDid) => ({
      opponentDid,
    }));
    expect(recentOpponentDids(games, 'did:me')).toEqual(['did:c', 'did:a', 'did:b']);
    expect(recentOpponentDids(games, 'did:me', 2)).toEqual(['did:c', 'did:a']);
  });
});

describe('updateForm', () => {
  it('sets a field from its input', () => {
    expect(updateForm(form(), 'color', 'black').color).toBe('black');
    expect(updateForm(form(), 'timeControl', '3+2').timeControl).toBe('3+2');
  });

  it('ignores inputs the form does not hold', () => {
    const before = form();
    expect(updateForm(before, 'opponent', 'x')).toBe(before);
  });
});

describe('opponentOptions', () => {
  const ana = { did: 'did:plc:ana', handle: 'ana.bsky.social', name: 'Ana Ruiz' };

  it('lists the recent opponents when nothing is typed', () => {
    expect(opponentOptions([ana], ' ')).toEqual([ana]);
  });

  it('adds a typed handle as a new opponent', () => {
    expect(opponentOptions([ana], '@Bob.bsky.social')).toEqual([
      { did: null, handle: 'bob.bsky.social', name: '@bob.bsky.social' },
    ]);
  });

  it('does not repeat a recent opponent typed in full', () => {
    expect(opponentOptions([ana], 'ana.bsky.social')).toEqual([ana]);
  });
});
