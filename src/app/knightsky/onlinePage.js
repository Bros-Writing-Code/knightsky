import { getProfile, initAuth, onSessionDeleted } from '../../atproto/auth.js';
import { createRecordWriter } from '../../atproto/records.js';
import { createOnlineGames } from '../online/onlineGames.js';
import { renderMoveList } from './moveList.js';
import { onlineGameView } from './onlineGameView.js';

const el = (id) => document.getElementById(id);

class OnlinePage {
  constructor({ ground, dialog }) {
    this.ground = ground;
    this.dialog = dialog;
    this.selectedId = new URLSearchParams(location.search).get('game') || '';
    this.positionKey = '';
    this.lifecycle = 0;
    this.names = new Map();
    /** "gameId pgn" of the position where my draw offer stands; the opponent's move ends it. */
    this.offeredAt = '';
    /** The game whose draw offer or acceptance is being saved, so only its button waits. */
    this.drawingId = '';
  }

  nameOf(did) {
    if (!this.names.has(did)) {
      this.names.set(did, did);
      getProfile(did)
        .then((profile) => {
          this.names.set(
            did,
            profile.displayName
              ? `${profile.displayName} (@${profile.handle})`
              : `@${profile.handle}`,
          );
          if (this.store) {
            this.renderList();
            this.renderPlayers(this.store.get(this.selectedId));
          }
        })
        .catch(() => {});
    }
    return this.names.get(did);
  }

  renderPlayers(view) {
    if (!view) {
      return;
    }
    el('opponent-name').textContent = this.nameOf(view.opponentDid);
    el('opponent-detail').textContent = view.myColor === 'white' ? 'Black' : 'White';
    el('player-name').textContent = 'You';
    el('player-detail').textContent = view.myColor === 'white' ? 'White' : 'Black';
    el('opponent-status').textContent = '';
    el('player-status').textContent = '';
  }

  renderList() {
    const list = el('online-games-list');
    const focused = document.activeElement?.dataset?.gameId;
    const games = this.store?.list() ?? [];
    list.replaceChildren();
    for (const view of games) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.gameId = view.gameId;
      const phase =
        view.phase === 'myTurn'
          ? 'Your move'
          : view.phase === 'theirTurn'
            ? 'Their move'
            : view.phase;
      button.textContent = `${this.nameOf(view.opponentDid)} · ${phase}`;
      if (view.gameId === this.selectedId) {
        button.setAttribute('aria-current', 'true');
      }
      button.addEventListener('click', () => this.select(view.gameId));
      const item = document.createElement('li');
      item.append(button);
      list.append(item);
    }
    if (focused) {
      list.querySelector(`[data-game-id="${CSS.escape(focused)}"]`)?.focus();
    }
    if (games.length) {
      el('online-message').textContent = '';
    }
  }

  renderGame(view) {
    const key = JSON.stringify([view.gameId, view.pgn, view.phase]);
    if (key !== this.positionKey && this.dialog.open) {
      this.dialog.close();
    }
    this.positionKey = key;
    try {
      const display = onlineGameView(view);
      this.currentGame = display.game;
      this.ground.set({
        fen: this.currentGame.fen(),
        turnColor: this.currentGame.turn(),
        check: this.currentGame.status().inCheck,
        lastMove: this.currentGame.lastMove(),
        movable: { color: display.movableColor, dests: this.currentGame.legalMoves() },
      });
      el('game-status').textContent = display.status;
      renderMoveList(el('move-list'), el('moves-empty'), view.pgn);
      this.renderPlayers(view);
      this.renderDraw(view);
    } catch {
      this.currentGame = undefined;
      this.ground.set({ movable: { color: undefined, dests: new Map() } });
      el('game-status').textContent = 'Could not load this game position.';
      this.renderDraw(undefined);
    }
  }

  /**
   * The draw button (#116): Accept draw when the opponent offers one, Draw offered while mine
   * stands, otherwise Offer draw. Only in a game that is going on, and not while a draw is saving.
   */
  renderDraw(view) {
    const button = el('offer-draw');
    const playing = view?.phase === 'myTurn' || view?.phase === 'theirTurn';
    const offered = playing && this.offeredAt === `${view.gameId} ${view.pgn}`;
    button.textContent =
      playing && view.drawOffered ? 'Accept draw' : offered ? 'Draw offered' : 'Offer draw';
    button.disabled = !playing || this.drawingId === view.gameId || (offered && !view.drawOffered);
  }

  /** Offers a draw, or accepts the opponent's offer, in the selected game (#116). */
  async draw() {
    const id = this.selectedId;
    const source = this.store;
    const view = source?.get(id);
    if (!view || this.drawingId === id) {
      return;
    }
    const accepting = view.drawOffered;
    this.drawingId = id;
    this.renderDraw(view);
    const result = await (accepting ? source.acceptDraw(id) : source.offerDraw(id));
    if (this.drawingId === id) {
      this.drawingId = '';
    }
    if (source !== this.store || id !== this.selectedId) {
      return; // another game is shown now; its button never waited on this one
    }
    const latest = source.get(id);
    if (result.ok && !accepting && latest) {
      this.offeredAt = `${id} ${latest.pgn}`;
    }
    if (latest) {
      this.renderGame(latest);
    }
    if (!result.ok) {
      el('game-status').textContent =
        `Could not ${accepting ? 'accept' : 'offer'} a draw: ${result.error}.`;
    }
  }

  select(id) {
    const view = this.store?.get(id);
    if (!view) {
      return;
    }
    this.selectedId = id;
    const url = new URL(location.href);
    url.searchParams.set('game', id);
    history.replaceState(history.state, '', url);
    this.positionKey = '';
    if (this.dialog.open) {
      this.dialog.close();
    }
    this.ground.cancelMove();
    this.ground.set({ orientation: view.myColor });
    this.renderGame(view);
    this.renderList();
  }

  onChange(id) {
    const view = this.store?.get(id);
    if (id === this.selectedId && view) {
      if (!this.currentGame) {
        this.ground.set({ orientation: view.myColor });
      }
      this.renderGame(view);
    }
    this.renderList();
  }

  async move(from, to) {
    const view = this.store?.get(this.selectedId);
    if (!view || !this.currentGame || view.phase !== 'myTurn') {
      if (view) {
        this.renderGame(view);
      }
      return;
    }
    const key = this.positionKey;
    const id = this.selectedId;
    let promotion = '';
    if (this.currentGame.isPromotion(from, to)) {
      this.dialog.returnValue = '';
      promotion = await new Promise((resolve) => {
        this.dialog.addEventListener('close', () => resolve(this.dialog.returnValue), {
          once: true,
        });
        this.dialog.showModal();
      });
      if (
        !promotion ||
        key !== this.positionKey ||
        id !== this.selectedId ||
        this.store?.get(id)?.phase !== 'myTurn'
      ) {
        const latest = this.store?.get(this.selectedId);
        if (latest) {
          this.renderGame(latest);
        }
        return;
      }
    }
    const source = this.store;
    const result = await source.move(id, from + to + promotion);
    if (source !== this.store || id !== this.selectedId) {
      return;
    }
    const latest = this.store.get(id);
    if (latest) {
      this.renderGame(latest);
    }
    if (!result.ok && !latest?.error) {
      el('game-status').textContent = result.error;
    }
  }

  stop() {
    this.lifecycle += 1;
    this.store?.stop();
    this.store = undefined;
    this.session = undefined;
    this.currentGame = undefined;
    this.positionKey = '';
    if (this.dialog.open) {
      this.dialog.close();
    }
    this.ground.set({
      fen: 'start',
      check: false,
      lastMove: undefined,
      movable: { color: undefined, dests: new Map() },
    });
    renderMoveList(el('move-list'), el('moves-empty'), '');
    this.offeredAt = '';
    this.drawingId = '';
    this.renderDraw(undefined);
    el('opponent-name').textContent = 'Opponent';
    el('opponent-detail').textContent = 'Waiting for a game';
    el('player-detail').textContent = 'Waiting for a game';
  }

  onError(id, error) {
    if (id === null && error.code === 'NetworkError') {
      el('online-connection').textContent = 'Connection lost. Reconnecting…';
      return;
    }
    const message =
      error.code === 'NetworkError'
        ? 'Connection lost. Reconnecting…'
        : `Could not update online games: ${error.message}`;
    if (id === this.selectedId) {
      el('game-status').textContent = message;
    } else {
      el('online-message').textContent = message;
    }
  }

  async start() {
    const generation = ++this.lifecycle;
    try {
      const restored = await initAuth();
      if (generation !== this.lifecycle) {
        return;
      }
      if (!restored) {
        el('online-message').textContent = 'Sign in to see your online games.';
        el('online-sign-in').hidden = false;
        el('game-status').textContent = 'Sign in to play online.';
        return;
      }
      this.session = restored;
      this.store = createOnlineGames({
        myDid: restored.sub,
        writer: createRecordWriter(restored),
        onChange: (id) => this.onChange(id),
        onError: (id, error) => this.onError(id, error),
        onReconnect: () => {
          el('online-connection').textContent = '';
        },
      });
      el('online-message').textContent = 'Your games will appear here as they are found.';
      el('game-status').textContent = this.selectedId
        ? 'Waiting for the selected game…'
        : 'Choose an online game to play.';
      this.renderList();
    } catch {
      if (generation !== this.lifecycle) {
        return;
      }
      el('online-message').textContent =
        'Could not load your session. Please try signing in again.';
      el('online-sign-in').hidden = false;
      el('game-status').textContent = 'Online games are unavailable.';
    }
  }

  sessionDeleted(sub) {
    if (this.session?.sub !== sub) {
      return;
    }
    this.stop();
    el('online-games-list').replaceChildren();
    el('online-connection').textContent = '';
    el('online-message').textContent = 'Your session ended. Please sign in again.';
    el('online-sign-in').hidden = false;
    el('game-status').textContent = 'Sign in to play online.';
  }
}

/** Connect the online store to the Play screen. */
export function mountOnlinePage(options) {
  const page = new OnlinePage(options);
  el('online-games-section').hidden = false;
  el('game-format').textContent = 'Correspondence · no time limit';
  onSessionDeleted((sub) => page.sessionDeleted(sub));
  el('offer-draw').addEventListener('click', () => void page.draw());
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      page.stop();
    }
  });
  void page.start();
  return page;
}
