import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatLeaderboard, mountLeaderboard, unreachableNote } from '../leaderboard.js';

/** A ranked row as getFriendLeaderboard() returns it. */
const row = (fields) => ({
  did: 'did:example:x',
  isMe: false,
  rating: 1200,
  wins: 0,
  losses: 0,
  draws: 0,
  games: 0,
  provisional: true,
  ...fields,
});

const ALICE = row({
  did: 'did:example:alice',
  handle: 'alice.test',
  displayName: 'Alice',
  rating: 1248,
  wins: 4,
  losses: 1,
  draws: 1,
  games: 6,
  provisional: false,
});
const ME = row({ did: 'did:example:me', isMe: true, rating: 1216, wins: 1, games: 1 });
const BOB = row({ did: 'did:example:bob', handle: 'bob.test', rating: 1184, losses: 1, games: 1 });

describe('formatLeaderboard', () => {
  it('ranks rows in order and names each player', () => {
    expect(formatLeaderboard([ALICE, ME, BOB])).toEqual([
      { rank: 1, name: 'Alice (@alice.test)', rating: '1248', record: '4-1-1', isMe: false },
      { rank: 2, name: 'You', rating: '1216?', record: '1-0-0', isMe: true },
      { rank: 3, name: '@bob.test', rating: '1184?', record: '0-1-0', isMe: false },
    ]);
  });

  it('falls back to the DID when a friend has no handle', () => {
    expect(formatLeaderboard([row({ did: 'did:example:nohandle' })])[0].name).toBe(
      'did:example:nohandle',
    );
  });
});

describe('unreachableNote', () => {
  it('says unreadable friends are left out, and names my own repo separately', () => {
    expect(unreachableNote([], 'did:me')).toBe('');
    expect(unreachableNote(['did:a'], 'did:me')).toBe(
      'Could not read games from 1 friend, so they are not listed. Try refreshing.',
    );
    expect(unreachableNote(['did:a', 'did:b'], 'did:me')).toContain('2 friends');
    expect(unreachableNote(['did:me'], 'did:me')).toBe(
      'Could not read your own games, so your rating may be off.',
    );
    expect(unreachableNote(['did:me', 'did:a'], 'did:me')).toBe(
      'Could not read your own games, so your rating may be off. ' +
        'Could not read games from 1 friend, so they are not listed. Try refreshing.',
    );
  });
});

describe('mountLeaderboard', () => {
  let elements;
  beforeEach(() => {
    elements = {};
    for (const id of [
      'leaderboard-status',
      'leaderboard-table',
      'leaderboard-note',
      'leaderboard-legend',
    ]) {
      elements[id] = { hidden: false, textContent: '' };
    }
    elements['leaderboard-rows'] = {
      children: [],
      replaceChildren(...children) {
        this.children = children;
      },
    };
    vi.stubGlobal('document', {
      getElementById: (id) => elements[id],
      createElement: (tag) => ({
        tag,
        className: '',
        textContent: '',
        children: [],
        append(...children) {
          this.children.push(...children);
        },
      }),
    });
  });

  const cells = (tr) => tr.children.map((td) => td.textContent);

  it('fills the table and highlights my row', async () => {
    const load = vi.fn().mockResolvedValue({ players: [ALICE, ME, BOB], unreachable: [] });
    await mountLeaderboard('did:example:me', { load });
    expect(load).toHaveBeenCalledWith('did:example:me');
    const rows = elements['leaderboard-rows'].children;
    expect(rows.map(cells)).toEqual([
      ['1', 'Alice (@alice.test)', '1248', '4-1-1'],
      ['2', 'You', '1216?', '1-0-0'],
      ['3', '@bob.test', '1184?', '0-1-0'],
    ]);
    expect(rows.map((tr) => tr.className)).toEqual(['', 'me', '']);
    expect(elements['leaderboard-status'].hidden).toBe(true);
    expect(elements['leaderboard-table'].hidden).toBe(false);
    expect(elements['leaderboard-legend'].hidden).toBe(false);
    expect(elements['leaderboard-note'].hidden).toBe(true);
  });

  it('says when some friends could not be read', async () => {
    const load = vi.fn().mockResolvedValue({
      players: [ALICE, ME, BOB],
      unreachable: ['did:example:bob', 'did:example:alice'],
    });
    await mountLeaderboard('did:example:me', { load });
    expect(elements['leaderboard-note'].hidden).toBe(false);
    expect(elements['leaderboard-note'].textContent).toContain('2 friends');
  });

  it('explains an empty leaderboard (no mutuals have played) instead of showing only me', async () => {
    const load = vi.fn().mockResolvedValue({ players: [ME], unreachable: [] });
    await mountLeaderboard('did:example:me', { load });
    expect(elements['leaderboard-table'].hidden).toBe(true);
    expect(elements['leaderboard-legend'].hidden).toBe(true);
    expect(elements['leaderboard-status'].textContent).toContain('No friends on Knightsky yet');
  });

  it('does not claim "no friends" when a friend could not be read (#144 review)', async () => {
    const load = vi.fn().mockResolvedValue({ players: [ME], unreachable: ['did:example:bob'] });
    await mountLeaderboard('did:example:me', { load });
    expect(elements['leaderboard-status'].hidden).toBe(true);
    expect(elements['leaderboard-table'].hidden).toBe(false);
    expect(elements['leaderboard-rows'].children).toHaveLength(1); // just me
    expect(elements['leaderboard-note'].hidden).toBe(false);
    expect(elements['leaderboard-note'].textContent).toContain('1 friend');
  });

  it('shows an error instead of throwing when loading fails', async () => {
    const load = vi.fn().mockRejectedValue(new Error('NetworkError'));
    await expect(mountLeaderboard('did:example:me', { load })).resolves.toBeUndefined();
    expect(elements['leaderboard-table'].hidden).toBe(true);
    expect(elements['leaderboard-status'].textContent).toContain('Could not load');
  });
});
