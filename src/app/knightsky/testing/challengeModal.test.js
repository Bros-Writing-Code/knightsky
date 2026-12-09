import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TIME_CONTROLS } from '../../game/timeControl.js';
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
  select() {
    this.selected = true;
  }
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
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-step').hidden).toBe(false));
  const confirmation = find((n) => n.tag === 'span' && n.textContent.startsWith('You play'));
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
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-step').hidden).toBe(false));
  expect(
    find((n) => n.tag === 'span' && n.textContent.startsWith('You play')).textContent,
  ).toContain('3+2 Blitz');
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

/** Picks Bob and creates the invite, then waits for the copy-link step. */
async function createInvite() {
  input(
    find((n) => n.id === 'challenge-query'),
    player.handle,
  );
  submit();
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-step').hidden).toBe(false));
}

const heading = () => find((n) => n.id === 'challenge-title');
const copyButton = () => find((n) => n.class === 'button primary copy-button');

it('says it creates an invite, not that it sends one (#257)', async () => {
  input(
    find((n) => n.id === 'challenge-query'),
    player.handle,
  );
  // A typed handle is shown as typed until it is looked up.
  expect(find((n) => n.type === 'submit').textContent).toBe('Create invite for @bob.bsky.social');
  expect(
    find((n) => n.class === 'muted small' && n.textContent.startsWith('Next')).textContent,
  ).toBe(
    'Next you get a link to send @bob.bsky.social. Nothing reaches @bob.bsky.social until you send it.',
  );
  await createInvite();
  expect(heading().textContent).toBe('One More Step...');
  expect(find((n) => n.class === 'not-sent').children).toEqual(['Not sent yet']);
  expect(find((n) => n.id === 'challenge-link').value).toBe('https://example.test/invite');
  expect(find((n) => n.class === 'challenge-copied').hidden).toBe(true);
});

it('moves to the send-it step once the link is copied (#257)', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await createInvite();
  copyButton().dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect(find((n) => n.class === 'challenge-copied').hidden).toBe(false));
  expect(writeText).toHaveBeenCalledWith('https://example.test/invite');
  expect(heading().textContent).toBe('Link copied!');
  expect(find((n) => n.class === 'challenge-step').hidden).toBe(true);
  expect(find((n) => n.class === 'step-title' && n.textContent.startsWith('...')).textContent).toBe(
    '...Now send it to Bob',
  );
});

it('stays on the copy step and selects the link when the clipboard is refused (#257)', async () => {
  vi.stubGlobal('navigator', {
    clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
  });
  await createInvite();
  copyButton().dispatchEvent(new Event('click'));
  const link = find((n) => n.id === 'challenge-link');
  await vi.waitFor(() => expect(link.selected).toBe(true));
  expect(heading().textContent).toBe('One More Step...');
  expect(find((n) => n.class === 'challenge-copied').hidden).toBe(true);
  expect(copyButton().children[1].textContent).toBe('Press Ctrl+C to copy');
});
