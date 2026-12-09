import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inviteLink } from '../../../atproto/records.js';
import { mountOnlinePage } from '../onlinePage.js';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  profile: vi.fn(),
  deleted: vi.fn(),
  create: vi.fn(),
}));
vi.mock('../../../atproto/auth.js', () => ({
  initAuth: mocks.auth,
  getProfile: mocks.profile,
  onSessionDeleted: mocks.deleted,
}));
vi.mock('../../../atproto/records.js', async (importOriginal) => ({
  // The real inviteLink (#224), so the copied link is the one the invite dialog shows.
  inviteLink: (await importOriginal()).inviteLink,
  createRecordWriter: vi.fn(() => ({})),
}));
vi.mock('../../online/onlineGames.js', () => ({ createOnlineGames: mocks.create }));

class Element extends EventTarget {
  constructor() {
    super();
    this.children = [];
    this.dataset = {};
    this.hidden = false;
    this.textContent = '';
    this.style = {};
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
    };
  }
  focus() {
    document.activeElement = this;
  }
  append(...elements) {
    this.children.push(...elements);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  setAttribute(name, value) {
    this[name] = value;
  }
  querySelector() {
    return null;
  }
  showModal() {
    this.open = true;
  }
  close() {
    if (this.open) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    }
  }
}

let elements, views, options, store, ground, picker;
const view = (overrides = {}) => ({
  gameId: 'game-a',
  opponentDid: 'did:plc:bob',
  myColor: 'black',
  pgn: '1. e4',
  phase: 'myTurn',
  outcome: null,
  rejection: null,
  refused: null,
  error: null,
  drawOffered: false,
  timeControl: null,
  ...overrides,
});

/** All text in a fake element and its children, as a browser's textContent would give. */
const allText = (node) =>
  typeof node === 'string' ? node : node.textContent + node.children.map(allText).join('');
/** The first element under `node` (itself included) that `test` accepts. */
const findIn = (node, test) => {
  if (typeof node === 'string') {
    return undefined;
  }
  if (test(node)) {
    return node;
  }
  for (const child of node.children) {
    const found = findIn(child, test);
    if (found) {
      return found;
    }
  }
  return undefined;
};

beforeEach(() => {
  vi.clearAllMocks();
  options = undefined;
  elements = new Map();
  vi.stubGlobal('document', {
    getElementById: (id) => {
      if (!elements.has(id)) {
        elements.set(id, new Element());
      }
      return elements.get(id);
    },
    createElement: () => new Element(),
    activeElement: null,
  });
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('location', new URL('https://example.test/play.html?mode=online'));
  vi.stubGlobal('history', {
    state: null,
    replaceState: vi.fn((_state, _title, url) => vi.stubGlobal('location', new URL(url))),
  });
  views = new Map();
  store = {
    list: () => [...views.values()],
    get: (id) => views.get(id),
    move: vi.fn(),
    stop: vi.fn(),
    clock: vi.fn(() => null),
    claimTimeout: vi.fn(async () => ({ ok: true })),
    offerDraw: vi.fn(async () => ({ ok: true })),
    acceptDraw: vi.fn(async () => ({ ok: true })),
  };
  mocks.auth.mockResolvedValue({ sub: 'did:plc:alice' });
  mocks.profile.mockRejectedValue(new Error('offline'));
  mocks.create.mockImplementation((args) => {
    options = args;
    return store;
  });
  ground = { set: vi.fn(), cancelMove: vi.fn() };
  // A fake of the board's promotion picker (#260): open until a choice or close().
  picker = {
    open: false,
    finish: null,
    ask: vi.fn(() => {
      picker.open = true;
      return new Promise((resolve) => {
        picker.finish = (choice) => {
          picker.open = false;
          resolve(choice);
        };
      });
    }),
    close: vi.fn(() => picker.finish?.(null)),
  };
});
/** Every page mounted by a test, stopped afterwards so its clock timer ends with the test. */
let pages = [];
afterEach(() => {
  pages.forEach((page) => page.stop());
  pages = [];
  vi.unstubAllGlobals();
});

async function mounted(extra = {}) {
  const page = mountOnlinePage({ ground, promotionPicker: picker, ...extra });
  pages.push(page);
  await vi.waitFor(() => expect(options).toBeDefined());
  return page;
}

describe('online Play screen', () => {
  it('restores the selected online game from the URL after a reload', async () => {
    const gameId = 'at://did:plc:alice/app.knightsky.game/123';
    const page = await mounted();
    views.set(gameId, view({ gameId }));
    page.select(gameId);
    expect(location.searchParams.get('game')).toBe(gameId);
    expect(location.searchParams.get('mode')).toBe('online');

    options = undefined;
    ground.set.mockClear();
    await mounted();
    options.onChange(gameId, 'updated');
    expect(ground.set).toHaveBeenCalledWith({ orientation: 'black' });
    expect(elements.get('game-status').textContent).toBe('Your move.');
  });

  it('keeps the connection warning through a profile redraw and clears it on reconnect', async () => {
    let resolveProfile;
    const bobProfile = new Promise((resolve) => {
      resolveProfile = resolve;
    });
    // My own profile is looked up first (#179), so answer by DID.
    mocks.profile.mockImplementation((did) =>
      did === 'did:plc:bob' ? bobProfile : Promise.reject(new Error('offline')),
    );
    await mounted();
    views.set('game-a', view());
    options.onChange('game-a', 'updated');
    options.onError(null, { code: 'NetworkError' });
    resolveProfile({ handle: 'bob.example' });

    await vi.waitFor(() => {
      const [item] = elements.get('online-games-list').children;
      expect(allText(item)).toContain('@bob.example');
    });
    expect(elements.get('online-connection').textContent).toBe('Connection lost. Reconnecting…');
    options.onReconnect();
    expect(elements.get('online-connection').textContent).toBe('');
  });

  it('renders moves from PGN containing headers and comments', async () => {
    const page = await mounted();
    views.set(
      'game-a',
      view({ pgn: '[Event "Friendly"]\n\n1. e4 {Good move} e5', myColor: 'white' }),
    );
    page.select('game-a');
    const row = elements.get('move-list').children[0];
    expect(row.children.map((cell) => cell.textContent)).toEqual(['1.', 'e4', 'e5']);
  });

  it('selects a game, sets the player orientation, submits a move and displays updates', async () => {
    const page = await mounted();
    views.set('game-a', view());
    options.onChange('game-a', 'updated');
    page.select('game-a');
    expect(ground.set).toHaveBeenCalledWith({ orientation: 'black' });
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: 'black' }) }),
    );
    store.move.mockImplementation(async () => {
      views.set('game-a', view({ pgn: '1. e4 e5', phase: 'theirTurn' }));
      options.onChange('game-a', 'updated');
      return { ok: true };
    });
    await page.move('e7', 'e5');
    expect(store.move).toHaveBeenCalledWith('game-a', 'e7e5');
    expect(elements.get('game-status').textContent).toContain('Waiting for the opponent');
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: undefined }) }),
    );
  });

  it('restores the position after a rejected write and shows the error', async () => {
    const page = await mounted();
    views.set('game-a', view());
    page.select('game-a');
    store.move.mockResolvedValue({ ok: false, error: 'offline' });
    await page.move('e7', 'e5');
    expect(elements.get('game-status').textContent).toBe('offline');
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: 'black' }) }),
    );
  });

  it("asks with the board's promotion picker, as against the computer (#260)", async () => {
    const page = await mounted();
    views.set(
      'game-a',
      view({ myColor: 'white', pgn: '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2', phase: 'myTurn' }),
    );
    store.move.mockResolvedValue({ ok: true });
    page.select('game-a');
    const pending = page.move('b7', 'a8');
    expect(picker.ask).toHaveBeenCalledWith(
      expect.objectContaining({ square: 'a8', color: 'white' }),
    );
    picker.finish('n');
    await pending;
    expect(store.move).toHaveBeenCalledWith('game-a', 'b7a8n');
  });

  it('cancels a pending promotion when the game changes', async () => {
    const page = await mounted();
    views.set(
      'game-a',
      view({ myColor: 'white', pgn: '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2', phase: 'myTurn' }),
    );
    page.select('game-a');
    const pending = page.move('b7', 'a8');
    expect(picker.open).toBe(true);
    views.set(
      'game-a',
      view({
        myColor: 'white',
        pgn: '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2',
        phase: 'ended',
        outcome: { result: 'loss', termination: 'resignation' },
      }),
    );
    options.onChange('game-a', 'updated');
    await pending;
    expect(picker.open).toBe(false);
    expect(store.move).not.toHaveBeenCalled();
  });

  it('stops watching and disables moves when the session ends', async () => {
    const page = await mounted();
    views.set('game-a', view());
    page.select('game-a');
    mocks.deleted.mock.calls[0][0]('did:plc:alice');
    expect(store.stop).toHaveBeenCalledOnce();
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: undefined }) }),
    );
    expect(elements.get('online-sign-in').hidden).toBe(false);
  });

  describe('draw button (#116)', () => {
    const drawButton = () => elements.get('offer-draw');
    const click = async () => {
      drawButton().dispatchEvent(new Event('click'));
      await vi.waitFor(() =>
        expect(
          store.offerDraw.mock.calls.length + store.acceptDraw.mock.calls.length,
        ).toBeGreaterThan(0),
      );
      await Promise.resolve();
    };

    it('offers a draw in a game that is going on, on my turn or theirs', async () => {
      const page = await mounted();
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      expect(drawButton().textContent).toBe('Offer draw');
      expect(drawButton().disabled).toBe(false);
      await click();
      expect(store.offerDraw).toHaveBeenCalledWith('game-a');
      await vi.waitFor(() => expect(drawButton().textContent).toBe('Draw offered'));
      expect(drawButton().disabled).toBe(true);
    });

    it("lets me offer again once the opponent's move ends my offer", async () => {
      const page = await mounted();
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      await click();
      await vi.waitFor(() => expect(drawButton().textContent).toBe('Draw offered'));
      views.set('game-a', view({ pgn: '1. e4 e5 2. Nf3', phase: 'myTurn' }));
      options.onChange('game-a', 'moved');
      expect(drawButton().textContent).toBe('Offer draw');
      expect(drawButton().disabled).toBe(false);
    });

    it("accepts the opponent's standing offer", async () => {
      const page = await mounted();
      views.set('game-a', view({ drawOffered: true }));
      page.select('game-a');
      expect(drawButton().textContent).toBe('Accept draw');
      expect(elements.get('game-status').textContent).toContain('offers a draw');
      await click();
      expect(store.acceptDraw).toHaveBeenCalledWith('game-a');
      expect(store.offerDraw).not.toHaveBeenCalled();
    });

    it('keeps the draw button of another game usable while an offer is being saved', async () => {
      const page = await mounted();
      /** @type {(result: { ok: boolean }) => void} */
      let finish = () => {};
      store.offerDraw.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      views.set('game-a', view({ gameId: 'game-a', phase: 'theirTurn' }));
      views.set('game-b', view({ gameId: 'game-b', phase: 'myTurn' }));
      page.select('game-a');
      await click(); // A's offer is still saving
      expect(drawButton().disabled).toBe(true);
      page.select('game-b');
      expect(drawButton().disabled).toBe(false);
      finish({ ok: true });
      await vi.waitFor(() => expect(store.offerDraw).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      await Promise.resolve();
      expect(drawButton().textContent).toBe('Offer draw');
      expect(drawButton().disabled).toBe(false); // still usable after A's offer settles
    });

    it("says how the opponent's offer ends, on my turn and on theirs", async () => {
      const page = await mounted();
      views.set('game-a', view({ drawOffered: true, phase: 'myTurn' }));
      page.select('game-a');
      expect(elements.get('game-status').textContent).toContain('Accept it, or move to decline.');
      views.set('game-a', view({ drawOffered: true, phase: 'theirTurn' }));
      options.onChange('game-a', 'updated');
      const status = elements.get('game-status').textContent;
      expect(status).toContain('You can accept it until they move.');
      expect(status).not.toContain('move to decline');
      expect(drawButton().textContent).toBe('Accept draw');
      expect(drawButton().disabled).toBe(false);
    });

    it('is disabled before the game starts and after it ends', async () => {
      const page = await mounted();
      views.set('game-a', view({ phase: 'waiting' }));
      page.select('game-a');
      expect(drawButton().disabled).toBe(true);
      views.set(
        'game-a',
        view({ phase: 'ended', outcome: { result: 'draw', termination: 'agreement' } }),
      );
      options.onChange('game-a', 'updated');
      expect(drawButton().disabled).toBe(true);
    });

    it('shows why an offer failed and lets me try again', async () => {
      const page = await mounted();
      views.set('game-a', view());
      page.select('game-a');
      store.offerDraw.mockResolvedValueOnce({ ok: false, error: 'Still saving the last change' });
      await click();
      await vi.waitFor(() =>
        expect(elements.get('game-status').textContent).toBe(
          'Could not offer a draw: Still saving the last change.',
        ),
      );
      expect(drawButton().textContent).toBe('Offer draw');
      expect(drawButton().disabled).toBe(false);
    });
  });

  describe('premoves (#139)', () => {
    const fakeQueue = (next = null) => ({
      fen: vi.fn((fen) => fen),
      drawArrows: vi.fn(),
      clear: vi.fn(),
      next: vi.fn(() => next),
      size: 0,
    });

    it("keeps my pieces movable and the queue drawn on the opponent's turn", async () => {
      const premoves = fakeQueue();
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      expect(ground.set).toHaveBeenLastCalledWith(
        expect.objectContaining({ movable: expect.objectContaining({ color: 'black' }) }),
      );
      expect(premoves.drawArrows).toHaveBeenCalled();
      expect(premoves.next).not.toHaveBeenCalled(); // it waits for their move
    });

    it("plays the first queued premove once the opponent's move lands", async () => {
      const premoves = fakeQueue({ from: 'e7', to: 'e5', promotion: '' });
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      store.move.mockResolvedValue({ ok: true });
      views.set('game-a', view({ pgn: '1. e4', phase: 'myTurn' }));
      options.onChange('game-a', 'moved');
      await vi.waitFor(() => expect(store.move).toHaveBeenCalledWith('game-a', 'e7e5'));
    });

    it('promotes a queued premove without asking', async () => {
      const premoves = fakeQueue({ from: 'b7', to: 'a8', promotion: 'q' });
      const page = await mounted({ premoves });
      views.set(
        'game-a',
        view({ myColor: 'white', pgn: '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2', phase: 'myTurn' }),
      );
      store.move.mockResolvedValue({ ok: true });
      page.select('game-a');
      await vi.waitFor(() => expect(store.move).toHaveBeenCalledWith('game-a', 'b7a8q'));
      expect(picker.open).not.toBe(true);
    });

    it('drops the queue when the game ends or I switch games', async () => {
      const premoves = fakeQueue();
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      premoves.clear.mockClear();
      views.set(
        'game-a',
        view({ phase: 'ended', outcome: { result: 'win', termination: 'resignation' } }),
      );
      options.onChange('game-a', 'updated');
      expect(premoves.clear).toHaveBeenCalled();
      premoves.clear.mockClear();
      views.set('game-b', view({ gameId: 'game-b' }));
      page.select('game-b');
      expect(premoves.clear).toHaveBeenCalled();
    });

    it('does not play a queued premove in a game I switched to before it was sent', async () => {
      const premoves = fakeQueue({ from: 'e7', to: 'e5', promotion: '' });
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'myTurn' }));
      views.set('game-b', view({ gameId: 'game-b', phase: 'myTurn' }));
      store.move.mockResolvedValue({ ok: true });
      page.select('game-a'); // A's premove is taken and waits for this render to finish
      premoves.next.mockReturnValue(null);
      page.select('game-b');
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(store.move).not.toHaveBeenCalled();
    });

    it('keeps the rest of the queue while my move is being sent', async () => {
      const premoves = fakeQueue();
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'sending' }));
      page.select('game-a');
      premoves.clear.mockClear();
      options.onChange('game-a', 'updated');
      expect(premoves.clear).not.toHaveBeenCalled();
      expect(premoves.next).not.toHaveBeenCalled();
      expect(premoves.drawArrows).toHaveBeenCalled();
    });

    it('drops the queue when my move failed to send', async () => {
      const premoves = fakeQueue({ from: 'e7', to: 'e5', promotion: '' });
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'sending' }));
      page.select('game-a');
      views.set(
        'game-a',
        view({ phase: 'myTurn', error: { code: 'NetworkError', message: 'Offline' } }),
      );
      options.onChange('game-a', 'updated');
      expect(premoves.clear).toHaveBeenCalled();
      expect(premoves.next).not.toHaveBeenCalled();
    });

    it('keeps the premove it took when the same position is drawn again before sending', async () => {
      const premoves = fakeQueue({ from: 'g8', to: 'f6', promotion: '' });
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'myTurn' }));
      store.move.mockImplementation(async () => {
        views.set('game-a', view({ pgn: '1. e4 Nf6', phase: 'theirTurn' })); // as the store does
        return { ok: true };
      });
      page.select('game-a'); // takes ...Nf6, to send after this render
      options.onChange('game-a', 'updated'); // the same position drawn again before it is sent
      expect(premoves.next).toHaveBeenCalledTimes(1); // ...Ng4 is not taken yet
      await vi.waitFor(() => expect(store.move).toHaveBeenCalledWith('game-a', 'g8f6'));
      expect(store.move).toHaveBeenCalledTimes(1);
    });

    it('drops the queue when the opponent rejects my last move', async () => {
      const premoves = fakeQueue({ from: 'e7', to: 'e5', promotion: '' });
      const page = await mounted({ premoves });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      views.set('game-a', view({ phase: 'myTurn', rejection: { reason: 'illegal', message: '' } }));
      options.onChange('game-a', 'updated');
      expect(premoves.clear).toHaveBeenCalled();
      expect(premoves.next).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(store.move).not.toHaveBeenCalled();
    });

    it('is off unless the page passes a queue', async () => {
      const page = await mounted();
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      expect(ground.set).toHaveBeenLastCalledWith(
        expect.objectContaining({ movable: expect.objectContaining({ color: undefined }) }),
      );
    });
  });

  describe('Resign in online games (#117)', () => {
    const resignButton = () => elements.get('resign');
    const fakeConfirm = () => ({ reset: vi.fn() });

    it('is enabled only while the game can be resigned', async () => {
      const page = await mounted();
      views.set('game-a', view({ canResign: true }));
      page.select('game-a');
      expect(resignButton().disabled).toBe(false);
      views.set(
        'game-a',
        view({
          canResign: false,
          phase: 'ended',
          outcome: { result: 'loss', termination: 'resignation' },
        }),
      );
      options.onChange('game-a', 'updated');
      expect(resignButton().disabled).toBe(true);
    });

    it('resigns the selected game with the store, and waits while it is saved', async () => {
      let finish = () => {};
      store.resign = vi.fn(() => new Promise((resolve) => (finish = resolve)));
      const premoves = {
        fen: (f) => f,
        drawArrows: vi.fn(),
        clear: vi.fn(),
        next: vi.fn(() => null),
        size: 0,
      };
      const page = await mounted({ premoves });
      views.set('game-a', view({ canResign: true, phase: 'theirTurn' }));
      page.select('game-a');
      premoves.clear.mockClear();
      const pending = page.resign();
      expect(store.resign).toHaveBeenCalledWith('game-a');
      expect(premoves.clear).toHaveBeenCalled(); // queued premoves go with the game
      expect(resignButton().disabled).toBe(true);
      void page.resign(); // a second click while saving does nothing
      expect(store.resign).toHaveBeenCalledTimes(1);
      views.set(
        'game-a',
        view({
          canResign: false,
          phase: 'ended',
          outcome: { result: 'loss', termination: 'resignation' },
        }),
      );
      finish({ ok: true });
      await pending;
      expect(resignButton().disabled).toBe(true);
    });

    it('says why when the resignation could not be saved', async () => {
      store.resign = vi.fn(async () => ({ ok: false, error: 'Network down' }));
      const page = await mounted();
      views.set('game-a', view({ canResign: true }));
      page.select('game-a');
      await page.resign();
      expect(elements.get('game-status').textContent).toBe('Could not resign: Network down.');
      expect(resignButton().disabled).toBe(false);
    });

    it('cancels a half-armed Resign when I switch games or make my own move', async () => {
      const resignConfirm = fakeConfirm();
      store.move.mockResolvedValue({ ok: true });
      const page = await mounted({ resignConfirm });
      views.set('game-a', view({ canResign: true }));
      views.set('game-b', view({ gameId: 'game-b', canResign: true }));
      page.select('game-a');
      resignConfirm.reset.mockClear();
      page.select('game-b');
      expect(resignConfirm.reset).toHaveBeenCalled();
      resignConfirm.reset.mockClear();
      await page.move('e7', 'e5');
      expect(resignConfirm.reset).toHaveBeenCalled();
    });
  });

  describe('copy an open invite link again (#224, #257)', () => {
    const inviteId = 'at://did:plc:alice/app.knightsky.game/3kinvite';
    const card = () => elements.get('online-invite');
    const copyButton = () => findIn(card(), (node) => node.dataset?.copyId);

    async function withInvite(extra) {
      const page = await mounted(extra);
      views.set(inviteId, view({ gameId: inviteId, phase: 'waiting', pgn: '', openInvite: true }));
      options.onChange(inviteId, 'updated');
      page.select(inviteId);
      return page;
    }

    it('shows the selected invite as not sent yet, with Copy invite link', async () => {
      await withInvite();
      const [item] = elements.get('online-games-list').children;
      expect(allText(item)).toContain('Waiting for did:plc:bob');
      expect(card().hidden).toBe(false);
      expect(allText(card())).toContain('Invite to did:plc:bob');
      expect(allText(card())).toContain('Not sent yet');
      expect(allText(copyButton())).toBe('Copy invite link');
    });

    it('copies the link, then says to send it', async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const announcer = { say: vi.fn() };
      await withInvite({ announcer });
      copyButton().dispatchEvent(new Event('click'));
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(inviteLink(inviteId)));
      expect(allText(card())).toContain('Link copied! Now send it to did:plc:bob');
      expect(allText(card())).not.toContain('Not sent yet');
      expect(allText(copyButton())).toBe('Copy again');
      expect(announcer.say).toHaveBeenCalledWith('Invite link copied.');
      expect(elements.get('online-message').textContent).toBe('');
    });

    it("shows no card for Bob's invite that I accepted before his record is read", async () => {
      const page = await mounted();
      const bobsInvite = 'at://did:plc:bob/app.knightsky.game/3kbob';
      views.set(bobsInvite, view({ gameId: bobsInvite, phase: 'waiting', openInvite: false }));
      options.onChange(bobsInvite, 'updated');
      page.select(bobsInvite);
      expect(card().hidden).toBe(true);
      expect(allText(elements.get('online-games-list').children[0])).toContain(
        'Accepted, starting…',
      );
    });

    it('shows no card once the game has started or ended', async () => {
      const page = await mounted();
      views.set('game-a', view({ phase: 'myTurn' }));
      views.set(
        'game-b',
        view({
          gameId: 'game-b',
          phase: 'ended',
          outcome: { result: 'win', termination: 'resignation' },
        }),
      );
      options.onChange('game-a', 'updated');
      for (const id of ['game-a', 'game-b']) {
        page.select(id);
        expect(card().hidden).toBe(true);
      }
      const chips = elements.get('online-games-list').children.map(allText);
      expect(chips[0]).toContain('Your move');
      expect(chips[1]).toContain('You won');
    });

    it('shows the link to copy by hand when the clipboard cannot be used', async () => {
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      });
      await withInvite();
      copyButton().dispatchEvent(new Event('click'));
      await vi.waitFor(() =>
        expect(elements.get('online-message').textContent).toBe(
          `Copy this invite link: ${inviteLink(inviteId)}`,
        ),
      );
      expect(allText(card())).toContain('Not sent yet');
    });
  });

  describe('cancel an open invite (#225)', () => {
    const inviteId = 'at://did:plc:alice/app.knightsky.game/3kinvite';
    const invite = (overrides = {}) =>
      view({
        gameId: inviteId,
        phase: 'waiting',
        pgn: '',
        canCancel: true,
        openInvite: true,
        ...overrides,
      });
    const message = () => elements.get('online-message').textContent;
    const cancelButton = () =>
      findIn(elements.get('online-invite'), (node) => node.dataset?.cancelId);
    const click = () => cancelButton().dispatchEvent(new Event('click'));
    /** What the store does when an invite is cancelled. */
    const drop = () => {
      views.delete(inviteId);
      options.onChange(inviteId, 'updated');
    };

    async function withInvite(extra, { select = true } = {}) {
      const page = await mounted(extra);
      views.set(inviteId, invite());
      options.onChange(inviteId, 'updated');
      if (select) {
        page.select(inviteId); // the card with Cancel invite is the selected invite's (#257)
      }
      return page;
    }

    beforeEach(() => {
      vi.stubGlobal('CSS', { escape: (text) => text });
      store.cancelInvite = vi.fn(async () => {
        drop();
        return { ok: true };
      });
    });

    it('cancels on the second click, and the game leaves the list', async () => {
      const announcer = { say: vi.fn() };
      await withInvite({ announcer });
      expect(cancelButton().textContent).toBe('Cancel invite');
      click();
      expect(cancelButton().textContent).toBe('Confirm cancel?');
      expect(cancelButton()['aria-label']).toBeUndefined(); // it would hide the confirm label
      expect(announcer.say).toHaveBeenCalledWith(expect.stringContaining('Press again'));
      expect(store.cancelInvite).not.toHaveBeenCalled();
      click();
      expect(store.cancelInvite).toHaveBeenCalledWith(inviteId);
      expect(message()).toBe('Cancelling the invite…');
      await vi.waitFor(() => expect(message()).toBe('Invite cancelled.'));
      expect(elements.get('online-games-list').children).toEqual([]);
    });

    it('keeps the first click and the focus through a redraw', async () => {
      await withInvite();
      const button = cancelButton();
      button.focus();
      click();
      document.activeElement = button;
      const focus = vi.spyOn(button, 'focus');
      options.onChange(inviteId, 'updated');
      expect(cancelButton().textContent).toBe('Confirm cancel?');
      expect(focus).toHaveBeenCalled();
      click();
      expect(store.cancelInvite).toHaveBeenCalledTimes(1);
    });

    it('has no button while it cannot be cancelled, and forgets the first click', async () => {
      await withInvite();
      click();
      views.set(inviteId, invite({ canCancel: false }));
      options.onChange(inviteId, 'updated');
      expect(cancelButton()).toBeUndefined();
      views.set(inviteId, invite());
      options.onChange(inviteId, 'updated');
      expect(cancelButton().textContent).toBe('Cancel invite');
    });

    it('says why a cancel failed and keeps the invite', async () => {
      await withInvite();
      store.cancelInvite.mockResolvedValueOnce({ ok: false, error: 'offline' });
      click();
      click();
      await vi.waitFor(() => expect(message()).toBe('Could not cancel the invite: offline.'));
      expect(cancelButton().textContent).toBe('Cancel invite');
    });

    it('resets the page when the selected invite is dropped, here or in another tab', async () => {
      await withInvite();
      expect(location.searchParams.get('game')).toBe(inviteId);
      drop();
      expect(location.searchParams.has('game')).toBe(false);
      expect(elements.get('game-status').textContent).toBe('Choose an online game to play.');
      expect(elements.get('opponent-name').textContent).toBe('Opponent');
      expect(ground.set).toHaveBeenLastCalledWith(expect.objectContaining({ fen: 'start' }));
    });

    it('keeps the selected game when another invite is dropped', async () => {
      const page = await withInvite();
      views.set('game-a', view());
      page.select('game-a');
      drop();
      expect(location.searchParams.get('game')).toBe('game-a');
      expect(elements.get('game-status').textContent).toBe('Your move.');
    });

    it('keeps waiting for the game in the URL while other games change', async () => {
      vi.stubGlobal('location', new URL('https://example.test/play.html?game=game-a'));
      await withInvite({}, { select: false });
      drop();
      expect(location.searchParams.get('game')).toBe('game-a');
      expect(elements.get('game-status').textContent).toBe('Waiting for the selected game…');
    });
  });
});

describe('online clocks (#65)', () => {
  const timed = view({ timeControl: { initialMs: 180000, incrementMs: 2000 } });
  const times = (overrides = {}) => ({
    white: 170000,
    black: 61500,
    running: 'black',
    flagged: null,
    ...overrides,
  });

  it('shows both clocks and the time control, and leaves them blank when untimed', async () => {
    const page = await mounted();
    views.set('game-a', view());
    page.select('game-a');
    expect(elements.get('player-status').textContent).toBe('');
    expect(elements.get('game-format').textContent).toBe('Correspondence · no time limit');

    store.clock.mockReturnValue(times());
    views.set('game-a', timed);
    page.select('game-a');
    expect(elements.get('player-status').textContent).toBe('1:02'); // I am Black
    expect(elements.get('opponent-status').textContent).toBe('2:50');
    expect(elements.get('game-format').textContent).toBe('Online · 3+2');
  });

  it('ticks the clocks, and stops my moves once my time has run out', async () => {
    const page = await mounted();
    store.clock.mockReturnValue(times());
    views.set('game-a', timed);
    page.select('game-a');
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: 'black' }) }),
    );

    store.clock.mockReturnValue(times({ black: 0, flagged: 'black' }));
    page.tick();
    expect(elements.get('player-status').textContent).toBe('0:00');
    expect(elements.get('game-status').textContent).toBe('You ran out of time.');
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: undefined }) }),
    );
    ground.set.mockClear();
    page.tick(); // still out of time: no second redraw
    expect(ground.set).not.toHaveBeenCalled();
  });

  it('#178: claims the timeout of every timed game in play once, shown or not', async () => {
    const page = await mounted();
    views.set('game-a', timed);
    views.set('game-b', { ...timed, gameId: 'game-b', phase: 'ended' });
    views.set('game-c', { ...view(), gameId: 'game-c' });
    page.select('game-a');
    page.tick();
    expect(store.claimTimeout).not.toHaveBeenCalled();

    store.clock.mockReturnValue(times({ black: 0, flagged: 'black' }));
    page.tick();
    page.tick();
    expect(store.claimTimeout).toHaveBeenCalledTimes(1);
    expect(store.claimTimeout).toHaveBeenCalledWith('game-a');
  });

  it("says when the opponent's time has run out", async () => {
    const page = await mounted();
    store.clock.mockReturnValue(times({ white: 0, running: 'white', flagged: 'white' }));
    views.set('game-a', { ...timed, phase: 'theirTurn' });
    page.select('game-a');
    expect(elements.get('game-status').textContent).toBe('Your opponent ran out of time.');
  });

  it('drops queued premoves once my time has run out', async () => {
    const premoves = { clear: vi.fn(), next: vi.fn(), fen: (fen) => fen, drawArrows: vi.fn() };
    const page = await mounted({ premoves });
    store.clock.mockReturnValue(times({ black: 0, flagged: 'black' }));
    views.set('game-a', timed);
    page.select('game-a');
    expect(premoves.next).not.toHaveBeenCalled();
    expect(premoves.clear).toHaveBeenCalled();
  });

  it('stops my moves and premoves as soon as my clock reads 0:00, before the tolerance', async () => {
    const premoves = { clear: vi.fn(), next: vi.fn(), fen: (fen) => fen, drawArrows: vi.fn() };
    const page = await mounted({ premoves });
    store.clock.mockReturnValue(times());
    views.set('game-a', timed);
    page.select('game-a');
    premoves.clear.mockClear();

    store.clock.mockReturnValue(times({ black: 0 })); // not flagged yet: no claim
    page.tick();
    expect(elements.get('game-status').textContent).toBe('You ran out of time.');
    expect(ground.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ movable: expect.objectContaining({ color: undefined }) }),
    );
    expect(premoves.clear).toHaveBeenCalled();
    expect(store.claimTimeout).not.toHaveBeenCalled();
  });

  describe('online game QoL: sounds, game-over panel and Rematch (#179)', () => {
    const fakeSounds = () => ({ play: vi.fn() });
    const fakePanel = () => ({ show: vi.fn(), close: vi.fn() });
    const ended = (overrides = {}) =>
      view({
        phase: 'ended',
        canResign: false,
        outcome: { result: 'win', termination: 'resignation' },
        ...overrides,
      });

    it("plays a sound for each new move, mine or the opponent's, but not for moves made before", async () => {
      const sounds = fakeSounds();
      const page = await mounted({ sounds });
      views.set('game-a', view({ pgn: '1. e4', phase: 'myTurn' }));
      page.select('game-a');
      expect(sounds.play).not.toHaveBeenCalled(); // opening a game plays nothing
      views.set('game-a', view({ pgn: '1. e4 e5 2. Nf3', phase: 'myTurn' }));
      options.onChange('game-a', 'moved');
      expect(sounds.play).toHaveBeenCalledTimes(1);
      expect(sounds.play).toHaveBeenLastCalledWith('move');
      views.set('game-a', view({ pgn: '1. e4 e5 2. Nf3 d5 3. Nxe5', phase: 'myTurn' }));
      options.onChange('game-a', 'moved');
      expect(sounds.play).toHaveBeenLastCalledWith('capture');
      views.set('game-b', view({ gameId: 'game-b', pgn: '1. d4 d5 2. c4' }));
      page.select('game-b');
      expect(sounds.play).toHaveBeenCalledTimes(2); // switching games plays nothing
    });

    it('opens the game-over panel when the shown game ends, with the result and the PGN', async () => {
      const sounds = fakeSounds();
      const gameOver = fakePanel();
      const page = await mounted({ sounds, gameOver });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      views.set('game-a', ended()); // the opponent resigned: no new move
      options.onChange('game-a', 'updated');
      expect(sounds.play).toHaveBeenLastCalledWith('end');
      expect(gameOver.show).toHaveBeenCalledTimes(1);
      const shown = gameOver.show.mock.calls[0][0];
      expect(shown.result).toBe('You won');
      expect(shown.reason).toBe('by resignation');
      expect(shown.pgn).toContain('[Result "0-1"]'); // I play Black and won
      expect(shown.pgn).toContain('1. e4');
      options.onChange('game-a', 'updated');
      expect(gameOver.show).toHaveBeenCalledTimes(1); // once per ending
    });

    it('words draws and multi-word endings', async () => {
      const gameOver = fakePanel();
      const page = await mounted({ gameOver });
      views.set('game-a', view({ phase: 'myTurn' }));
      page.select('game-a');
      views.set(
        'game-a',
        ended({ outcome: { result: 'draw', termination: 'threefoldRepetition' } }),
      );
      options.onChange('game-a', 'updated');
      const shown = gameOver.show.mock.calls[0][0];
      expect(shown.result).toBe('Draw');
      expect(shown.reason).toBe('by threefold repetition');
      expect(shown.pgn).toContain('[Result "1/2-1/2"]');
    });

    it('does not open the panel for a game that had already ended when I opened it', async () => {
      const gameOver = fakePanel();
      const sounds = fakeSounds();
      const page = await mounted({ gameOver, sounds });
      views.set('game-a', ended());
      page.select('game-a');
      options.onChange('game-a', 'updated');
      expect(gameOver.show).not.toHaveBeenCalled();
      expect(sounds.play).not.toHaveBeenCalled();
    });

    it('closes the panel when I switch to another game', async () => {
      const gameOver = fakePanel();
      const page = await mounted({ gameOver });
      views.set('game-a', view());
      views.set('game-b', view({ gameId: 'game-b' }));
      page.select('game-a');
      page.select('game-b');
      expect(gameOver.close).toHaveBeenCalled();
    });

    it('Rematch invites the same opponent with the colours swapped and the same clock', async () => {
      mocks.profile.mockResolvedValue({ handle: 'bob.test', displayName: 'Bob' });
      const gameOver = fakePanel();
      const timeControl = { initialMs: 300_000, incrementMs: 3_000 };
      // The new invite usually reaches the store only after sendInvite() returns.
      store.sendInvite = vi.fn(async () => ({
        ok: true,
        gameId: 'game-new',
        link: 'https://example.test/?invite=x',
      }));
      const page = await mounted({ gameOver });
      views.set('game-a', view({ phase: 'theirTurn', timeControl }));
      page.select('game-a');
      views.set('game-a', ended({ timeControl }));
      options.onChange('game-a', 'updated');
      await gameOver.show.mock.calls[0][0].onRematch();
      await vi.waitFor(() =>
        expect(store.sendInvite).toHaveBeenCalledWith('did:plc:bob', 'white', timeControl),
      );
      await vi.waitFor(() => expect(location.searchParams.get('game')).toBe('game-new'));
      // #257: nothing has reached Bob yet. The notice says nothing; the invite's card says it
      // is not sent, once the invite reaches the store.
      expect(elements.get('online-message').textContent).toBe('');
      expect(gameOver.close).toHaveBeenCalled();

      ground.set.mockClear();
      views.set(
        'game-new',
        view({ gameId: 'game-new', myColor: 'white', phase: 'waiting', pgn: '', openInvite: true }),
      );
      options.onChange('game-new', 'updated');
      expect(ground.set).toHaveBeenCalledWith({ orientation: 'white' });
      const card = elements.get('online-invite');
      expect(allText(card)).toContain('Rematch with Bob');
      expect(allText(card)).toContain('Not sent yet');
      expect(allText(document.activeElement)).toBe('Copy invite link');
    });

    it('looks up my name when the page starts, so Copy PGN has it the first time', async () => {
      mocks.profile.mockResolvedValue({ handle: 'alice.test', displayName: 'Alice' });
      const gameOver = fakePanel();
      const page = await mounted({ gameOver });
      expect(mocks.profile).toHaveBeenCalledWith('did:plc:alice');
      await vi.waitFor(() => expect(page.nameOf('did:plc:alice')).toBe('Alice (@alice.test)'));
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      views.set('game-a', ended());
      options.onChange('game-a', 'updated');
      expect(gameOver.show.mock.calls[0][0].pgn).toContain('Alice (@alice.test)');
    });

    it('says why when the rematch invite could not be sent', async () => {
      const gameOver = fakePanel();
      store.sendInvite = vi.fn(async () => ({ ok: false, error: 'Network down' }));
      const page = await mounted({ gameOver });
      views.set('game-a', view({ phase: 'theirTurn' }));
      page.select('game-a');
      views.set('game-a', ended());
      options.onChange('game-a', 'updated');
      gameOver.show.mock.calls[0][0].onRematch();
      await vi.waitFor(() =>
        expect(elements.get('online-message').textContent).toBe(
          'Could not send the rematch: Network down.',
        ),
      );
      expect(store.sendInvite).toHaveBeenCalledWith('did:plc:bob', 'white', undefined);
    });
  });
});
