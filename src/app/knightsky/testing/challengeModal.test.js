import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TIME_CONTROLS } from '../../chessground-demo/timeControl.js';
import { openChallengeModal } from '../challengeModal.js';

// Only the DOM operations used by the modal; services remain fake, as in onlinePage.test.js.
class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.disabled = false;
  }
  setAttribute(name, value) {
    this[name] = value;
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  focus() {}
  showModal() {}
}

let nodes, services;
const player = { did: 'did:plc:bob', handle: 'bob.bsky.social', name: 'Bob' };
const find = (predicate) => nodes.find(predicate);
const input = (node, value) => {
  node.value = value;
  const event = new Event('input');
  Object.defineProperty(event, 'target', { value: node });
  find((n) => n.tag === 'form').dispatchEvent(event);
};
const submit = () => find((n) => n.tag === 'form').dispatchEvent(new Event('submit'));

beforeEach(() => {
  nodes = [];
  vi.stubGlobal('document', {
    body: new Element('body'),
    createElement(tag) {
      const node = new Element(tag);
      nodes.push(node);
      return node;
    },
  });
  services = {
    signedIn: true,
    recentOpponents: vi.fn(async () => []),
    findPlayer: vi.fn(async () => player),
    sendInvite: vi.fn(async () => ({
      ok: true,
      gameId: 'game',
      link: 'https://example.test/invite',
    })),
  };
  openChallengeModal(services);
});
afterEach(() => vi.unstubAllGlobals());

it('offers exactly the shared choices in a labelled select, defaulting to 10+0', () => {
  const select = find((n) => n.name === 'timeControl');
  expect(select.tag).toBe('select');
  expect(select.value).toBe('10+0');
  expect(select.children.map((n) => [n.value, n.children[0]])).toEqual(
    TIME_CONTROLS.map((control) => [control.id, control.label]),
  );
  expect(find((n) => n.for === select.id).children).toEqual(['Time control']);
});

it.each([
  ['3+2', { initialMs: 180000, incrementMs: 2000 }],
  ['none', undefined],
])('sends the chosen %s terms and displays its confirmation', async (id, clock) => {
  input(
    find((n) => n.id === 'challenge-query'),
    player.handle,
  );
  input(
    find((n) => n.name === 'color' && n.value === 'white'),
    'white',
  );
  input(
    find((n) => n.name === 'timeControl'),
    id,
  );
  submit();
  await vi.waitFor(() =>
    expect(services.sendInvite).toHaveBeenCalledWith(player.did, 'white', clock),
  );
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-sent').hidden).toBe(false));
  const confirmation = find((n) => n.tag === 'p' && n.textContent.startsWith('You play'));
  expect(confirmation.textContent).toContain(TIME_CONTROLS.find((c) => c.id === id).label);
});

it('keeps confirmation terms captured at submit time and sends only once while pending', async () => {
  let finish;
  services.sendInvite.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  input(
    find((n) => n.id === 'challenge-query'),
    player.handle,
  );
  input(
    find((n) => n.name === 'timeControl'),
    '3+2',
  );
  submit();
  await vi.waitFor(() => expect(services.sendInvite).toHaveBeenCalledTimes(1));
  input(
    find((n) => n.name === 'timeControl'),
    'none',
  );
  submit();
  finish({ ok: true, gameId: 'game', link: 'https://example.test/invite' });
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-sent').hidden).toBe(false));
  expect(find((n) => n.tag === 'p' && n.textContent.startsWith('You play')).textContent).toContain(
    '3+2 Blitz',
  );
  expect(services.sendInvite).toHaveBeenCalledTimes(1);
});

it('preserves the selected control for retry when sending fails', async () => {
  services.sendInvite.mockResolvedValueOnce({ ok: false, error: 'Network down' });
  input(
    find((n) => n.id === 'challenge-query'),
    player.handle,
  );
  input(
    find((n) => n.name === 'timeControl'),
    '15+10',
  );
  submit();
  await vi.waitFor(() =>
    expect(find((n) => n.class === 'challenge-error').textContent).toBe('Network down'),
  );
  expect(find((n) => n.name === 'timeControl').value).toBe('15+10');
  expect(find((n) => n.type === 'submit').disabled).toBe(false);
});
