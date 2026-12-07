import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
vi.mock('../../../atproto/records.js', () => ({ createRecordWriter: vi.fn(() => ({})) }));
vi.mock('../../online/onlineGames.js', () => ({ createOnlineGames: mocks.create }));

class Element extends EventTarget {
  constructor() {
    super();
    this.children = [];
    this.dataset = {};
    this.hidden = false;
    this.textContent = '';
  }
  append(element) {
    this.children.push(element);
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

let elements, views, options, store, ground, dialog;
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
  ...overrides,
});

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
  dialog = new Element();
});
afterEach(() => vi.unstubAllGlobals());

async function mounted() {
  const page = mountOnlinePage({ ground, dialog });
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
    mocks.profile.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );
    await mounted();
    views.set('game-a', view());
    options.onChange('game-a', 'updated');
    options.onError(null, { code: 'NetworkError' });
    resolveProfile({ handle: 'bob.example' });

    await vi.waitFor(() => {
      const [item] = elements.get('online-games-list').children;
      expect(item.children[0].textContent).toContain('@bob.example');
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

  it('cancels a pending promotion when the game changes', async () => {
    const page = await mounted();
    views.set(
      'game-a',
      view({ myColor: 'white', pgn: '1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2', phase: 'myTurn' }),
    );
    page.select('game-a');
    const pending = page.move('b7', 'a8');
    expect(dialog.open).toBe(true);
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
    expect(dialog.open).toBe(false);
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
});
