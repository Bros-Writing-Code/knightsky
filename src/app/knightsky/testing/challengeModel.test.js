import { describe, expect, it } from 'vitest';
import {
  MAX_INCREMENT,
  MAX_MINUTES,
  challengeTerms,
  defaultForm,
  firstName,
  incrementSummary,
  liveControl,
  matchingPlayers,
  normalizeHandle,
  opponentOptions,
  paceLabel,
  recentOpponentDids,
  updateForm,
} from '../challengeModel.js';

/** @param {Partial<ReturnType<typeof defaultForm>>} changes */
const form = (changes = {}) => ({ ...defaultForm(), ...changes });

describe('liveControl', () => {
  it('uses the preset time and its default increment', () => {
    expect(liveControl(form())).toEqual({ ok: true, minutes: 5, increment: 3 });
    expect(liveControl(form({ preset: 'bullet' }))).toEqual({ ok: true, minutes: 1, increment: 1 });
  });

  it('uses the typed minutes for Custom, and a changed increment over the default', () => {
    expect(liveControl(form({ preset: 'custom', customMinutes: '20', increment: '10' }))).toEqual({
      ok: true,
      minutes: 20,
      increment: 10,
    });
    expect(liveControl(form({ increment: '0' }))).toEqual({ ok: true, minutes: 5, increment: 0 });
  });

  it.each([
    ['0', null],
    [String(MAX_MINUTES + 1), null],
    ['2.5', null],
    ['', null],
    ['10', '-1'],
    ['10', String(MAX_INCREMENT + 1)],
    ['10', ''],
    ['10', 'abc'],
  ])('refuses minutes %j with increment %j', (customMinutes, increment) => {
    const result = liveControl(form({ preset: 'custom', customMinutes, increment }));
    expect(result.ok).toBe(false);
  });
});

describe('challengeTerms', () => {
  it('sends a live game with its clock in milliseconds', () => {
    expect(challengeTerms(form({ color: 'white' }))).toEqual({
      ok: true,
      color: 'white',
      clock: { initialMs: 300_000, incrementMs: 3000 },
    });
  });

  it('sends a correspondence game without a clock', () => {
    expect(challengeTerms(form({ color: 'black', pace: 'correspondence' }))).toEqual({
      ok: true,
      color: 'black',
    });
  });

  it('picks the color for Random', () => {
    expect(challengeTerms(form(), () => 0.2)).toMatchObject({ color: 'white' });
    expect(challengeTerms(form(), () => 0.7)).toMatchObject({ color: 'black' });
  });

  it('passes on an invalid time control, but ignores it for correspondence', () => {
    const bad = { preset: 'custom', customMinutes: '0' };
    expect(challengeTerms(form(bad)).ok).toBe(false);
    expect(challengeTerms(form({ ...bad, pace: 'correspondence' })).ok).toBe(true);
  });
});

describe('labels', () => {
  it('describes the time control', () => {
    expect(paceLabel(form())).toBe('Blitz · 5 min + 3 sec');
    expect(paceLabel(form({ preset: 'custom', customMinutes: '15', increment: '0' }))).toBe(
      '15 min',
    );
    expect(paceLabel(form({ pace: 'correspondence' }))).toBe('No time limit');
  });

  it('describes the increment', () => {
    expect(incrementSummary(3)).toBe('+3 sec added after each move');
    expect(incrementSummary(0)).toBe('No increment');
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
    expect(updateForm(form(), 'customMinutes', '30').customMinutes).toBe('30');
  });

  it('resets a changed increment when the preset changes', () => {
    const changed = updateForm(form(), 'increment', '10');
    expect(updateForm(changed, 'preset', 'rapid')).toMatchObject({
      preset: 'rapid',
      increment: null,
    });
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
