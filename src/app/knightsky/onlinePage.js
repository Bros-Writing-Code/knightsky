import { getProfile, initAuth, onSessionDeleted } from '../../atproto/auth.js';
import { createRecordWriter, inviteLink } from '../../atproto/records.js';
import { opposite } from '../../shared/colors.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { resultToken } from '../board/gameOver.js';
import { soundForMove } from '../board/sounds.js';
import { createOnlineGames } from '../online/onlineGames.js';
import { loadAvatar } from './avatar.js';
import { renderMoveList } from './moveList.js';
import { clockText, onlineGameView, timeControlText } from './onlineGameView.js';

const el = (id) => document.getElementById(id);
/** What the page says while no game is selected. */
const CHOOSE_GAME = 'Choose an online game to play.';
const NO_TIME_LIMIT = 'Correspondence · no time limit';
/** The game-over panel's headline for my result (#179), as the status line words it. */
const HEADLINES = { win: 'You won', loss: 'You lost', draw: 'Draw' };

/**
 * What a game not started yet is waiting for (#257): my invite, for them to accept; theirs, which
 * I accepted, for the game to load.
 * @param {{ sentByMe?: boolean }} view
 */
export function waitingLabel(view) {
  return view.sentByMe === false ? 'Accepted, starting the game…' : 'Invite sent, waiting for them';
}

class OnlinePage {
  constructor({
    ground,
    dialog,
    premoves,
    resignConfirm,
    announcer,
    sounds,
    gameOver,
    headerAvatar,
  }) {
    this.ground = ground;
    this.headerAvatar = headerAvatar;
    this.dialog = dialog;
    /** The page's move sounds (#149, #179), for my moves and the opponent's. */
    this.sounds = sounds;
    /** The shared game-over panel (#150, #179), shown when the shown game ends. */
    this.gameOver = gameOver;
    /** The shown game, its move count and whether it had ended, at the last render (#179). */
    this.heard = { gameId: '', moves: 0, ended: false };
    /** Whether a rematch invite is being sent (#179), so a second click doesn't send two. */
    this.rematching = false;
    /** The two-click Resign button (#154); its armed state is reset when the game changes. */
    this.resignConfirm = resignConfirm ?? { reset() {} };
    /** Reads the armed Cancel invite button out (#225), as for Resign (#196). */
    this.announcer = announcer ?? { say() {} };
    /** The Cancel invite button of each invite that can be cancelled, by game ID (#225). */
    this.cancelButtons = new Map();
    /** The game whose resignation is being saved (#117), so its Resign button waits. */
    this.resigningId = '';
    /** The open invite whose link was just copied (#224), and what the list says about it. */
    this.copiedId = '';
    this.listNotice = '';
    /** The page's premove queue (#139): my pieces stay movable on the opponent's turn. */
    this.premoves = premoves;
    this.selectedId = new URLSearchParams(location.search).get('game') || '';
    this.positionKey = '';
    this.lifecycle = 0;
    this.names = new Map();
    /** "gameId pgn" of the position where my draw offer stands; the opponent's move ends it. */
    this.offeredAt = '';
    /** The game whose draw offer or acceptance is being saved, so only its button waits. */
    this.drawingId = '';
    /** The queued premove taken to send after this render, with the position it is for. */
    this.scheduled = null;
    /** Who had run out of time at the last render, so a tick redraws the game once (#65). */
    this.flagged = null;
    /** Games whose timeout this tab has claimed, so a failed write is not retried every tick. */
    this.timeoutClaims = new Set();
    /** The 100 ms timer that ticks the clocks, set by mountOnlinePage() and cleared by stop(). */
    this.timer = undefined;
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
    this.renderClocks(view);
  }

  /** #65: both clocks from the game records (ADR 0016); blank in an untimed game. */
  renderClocks(view) {
    const times = this.store?.clock(view.gameId) ?? null;
    const theirColor = view.myColor === 'white' ? 'black' : 'white';
    el('opponent-status').textContent = times ? clockText(times[theirColor]) : '';
    el('player-status').textContent = times ? clockText(times[view.myColor]) : '';
    el('game-format').textContent = timeControlText(view.timeControl);
    return times;
  }

  /** Called every 100 ms: ticks the clocks, and redraws the game once a side runs out. */
  tick() {
    this.claimTimeouts();
    const view = this.store?.get(this.selectedId);
    if (!view) {
      return;
    }
    const flagged = this.renderClocks(view)?.flagged ?? null;
    if (flagged !== this.flagged) {
      this.renderGame(view);
    }
  }

  /**
   * #178: ends every timed game in which a side has run out of time, not only the one shown, so
   * the result reaches both records (and My games) without opening the game.
   */
  claimTimeouts() {
    for (const game of this.store?.list() ?? []) {
      const inPlay = game.phase === 'myTurn' || game.phase === 'theirTurn';
      if (!game.timeControl || !inPlay || this.timeoutClaims.has(game.gameId)) {
        continue;
      }
      if (this.store.clock(game.gameId)?.flagged) {
        this.timeoutClaims.add(game.gameId);
        this.store.claimTimeout(game.gameId);
      }
    }
  }

  renderList() {
    const list = el('online-games-list');
    const focused = document.activeElement?.dataset ?? {};
    const games = this.store?.list() ?? [];
    const cancelButtons = new Map();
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
            : view.phase === 'waiting'
              ? waitingLabel(view)
              : view.phase;
      button.textContent = `${this.nameOf(view.opponentDid)} · ${phase}`;
      if (view.gameId === this.selectedId) {
        button.setAttribute('aria-current', 'true');
      }
      button.addEventListener('click', () => this.select(view.gameId));
      const item = document.createElement('li');
      item.append(button);
      if (view.phase === 'waiting' && view.sentByMe !== false) {
        // Only my own invite has a link worth sending (#257).
        item.append(this.copyInviteButton(view));
      }
      if (view.canCancel) {
        // The same element across redraws, so a redraw doesn't undo the first click.
        const cancel = this.cancelButtons.get(view.gameId) ?? this.cancelInviteButton(view.gameId);
        // A title, not an aria-label: that would hide the confirm label from screen readers.
        cancel.title = `Invite to ${this.nameOf(view.opponentDid)}`;
        cancelButtons.set(view.gameId, cancel);
        item.append(cancel);
      }
      list.append(item);
    }
    this.cancelButtons = cancelButtons; // forgets the buttons of invites that can't be cancelled
    this.restoreFocus(list, focused);
    if (games.length) {
      el('online-message').textContent = this.listNotice;
    }
  }

  /** Focuses the redrawn button that stands for the one focused before, given its dataset. */
  restoreFocus(list, { gameId, copyId, cancelId }) {
    const find = (name, id) => list.querySelector(`[data-${name}-id="${CSS.escape(id)}"]`);
    if (copyId) {
      find('copy', copyId)?.focus();
    } else if (gameId || cancelId) {
      // While a cancel (#225) is being saved its button is gone, so the game itself gets the focus;
      // once the game is dropped, the first one in the list does.
      const same = this.cancelButtons.get(cancelId) ?? find('game', gameId ?? cancelId);
      (same ?? list.querySelector('button'))?.focus();
    }
  }

  /**
   * #224: a button that copies an open invite's link again, e.g. after the invite dialog was
   * closed. The link is rebuilt from the game ID, the same one the dialog showed.
   */
  copyInviteButton(view) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'copy-invite';
    copy.dataset.copyId = view.gameId;
    copy.textContent = this.copiedId === view.gameId ? 'Copied' : 'Copy invite link';
    copy.setAttribute('aria-label', `Copy the invite link for ${this.nameOf(view.opponentDid)}`);
    copy.addEventListener('click', () => void this.copyInvite(view.gameId));
    return copy;
  }

  /** Copies an open invite's link; if the clipboard can't be used, shows the link to copy. */
  async copyInvite(gameId) {
    let link;
    try {
      link = inviteLink(gameId);
    } catch {
      this.showListNotice('This game has no invite link.');
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      this.copiedId = gameId;
      this.showListNotice('Invite link copied.');
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => {
        this.copiedId = '';
        this.showListNotice('');
      }, 2000);
    } catch {
      this.showListNotice(`Copy this invite link: ${link}`);
    }
  }

  /** #225: a two-click button that cancels an invite nobody accepted yet. */
  cancelInviteButton(gameId) {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cancel-invite';
    cancel.dataset.cancelId = gameId;
    createConfirmButton(cancel, {
      label: 'Cancel invite',
      confirmLabel: 'Confirm cancel?',
      onArm: () => this.announcer.say('Confirm cancel? Press again to cancel the invite.'),
      onConfirm: () => void this.cancelInvite(gameId),
    });
    return cancel;
  }

  /** Cancels an invite (#225). onChange() takes the game off the page; this only says how it went. */
  async cancelInvite(gameId) {
    const source = this.store;
    if (!source) {
      return;
    }
    // The timer of a link copied a moment ago would otherwise clear these messages.
    const notify = (text) => {
      clearTimeout(this.copiedTimer);
      this.copiedId = '';
      this.showListNotice(text);
    };
    notify('Cancelling the invite…');
    const result = await source.cancelInvite(gameId);
    if (source !== this.store) {
      return; // signed out meanwhile
    }
    notify(result.ok ? 'Invite cancelled.' : `Could not cancel the invite: ${result.error}.`);
  }

  /** A message under "Your online games" (a status region, so screen readers hear it). */
  showListNotice(text) {
    this.listNotice = text;
    el('online-message').textContent = text;
    this.renderList();
  }

  renderGame(view) {
    const key = JSON.stringify([view.gameId, view.pgn, view.phase]);
    if (key !== this.positionKey && this.dialog.open) {
      this.dialog.close();
    }
    this.positionKey = key;
    try {
      const display = onlineGameView(view, this.store?.clock(view.gameId));
      this.flagged = display.flagged;
      this.currentGame = display.game;
      // A premove already taken for this position stays the one shown and sent, so a second
      // render before it is sent doesn't take the next one too (#139).
      const scheduled = this.scheduled?.key === key ? this.scheduled.next : null;
      const next = scheduled ?? this.takePremove(view, display);
      this.ground.set({
        // With queued premoves (#139) made on it, so they don't slide back and forth.
        fen: this.premoves
          ? this.premoves.fen(this.currentGame.fen(), next ? [next] : [])
          : this.currentGame.fen(),
        turnColor: this.currentGame.turn(),
        check: this.currentGame.status().inCheck,
        lastMove: this.currentGame.lastMove(),
        movable: { color: this.movableColor(view, display), dests: this.currentGame.legalMoves() },
      });
      this.premoves?.drawArrows();
      if (next && !scheduled) {
        // After this render finishes, so the move isn't played in the middle of it; only if the
        // same game is still shown in the same position (not if I switched games meanwhile).
        const taken = { next, key };
        this.scheduled = taken;
        setTimeout(() => {
          if (this.scheduled !== taken) {
            return; // dropped meanwhile (another game, or the queue was cleared)
          }
          this.scheduled = null;
          if (view.gameId === this.selectedId && key === this.positionKey) {
            void this.move(next.from, next.to, next.promotion);
          }
        }, 0);
      }
      el('game-status').textContent = display.status;
      renderMoveList(el('move-list'), el('moves-empty'), view.pgn);
      this.renderPlayers(view);
      this.renderDraw(view);
      this.renderResign(view);
      this.followGame(view);
    } catch {
      this.currentGame = undefined;
      this.ground.set({ movable: { color: undefined, dests: new Map() } });
      el('game-status').textContent = 'Could not load this game position.';
      this.renderDraw(undefined);
      this.renderResign(undefined);
    }
  }

  /**
   * #179: a sound for each new move, mine or the opponent's, and the end sound and game-over
   * panel when the shown game ends. Opening a game, or switching to another, only notes where it
   * is, so nothing plays for moves made before, and an old finished game doesn't open the panel.
   */
  followGame(view) {
    const moves = this.currentGame.moves().length;
    const ended = view.phase === 'ended';
    const last = this.heard;
    this.heard = { gameId: view.gameId, moves, ended };
    if (last.gameId !== view.gameId) {
      return;
    }
    if (moves > last.moves) {
      this.sounds?.play(soundForMove({ san: this.currentGame.lastSan() ?? '', gameOver: ended }));
    } else if (ended && !last.ended) {
      this.sounds?.play('end'); // resigned, agreed a draw, or another end with no new move
    }
    if (ended && !last.ended && view.outcome) {
      this.showGameOver(view);
    }
  }

  /** The game-over panel (#150) for an online game (#179): result, reason, Rematch, Copy PGN. */
  showGameOver(view) {
    const { result, termination } = view.outcome;
    const winner =
      result === 'draw' ? null : result === 'win' ? view.myColor : opposite(view.myColor);
    const me = this.session ? this.nameOf(this.session.sub) : 'You';
    const them = this.nameOf(view.opponentDid);
    const players =
      view.myColor === 'white' ? { white: me, black: them } : { white: them, black: me };
    this.gameOver?.show({
      result: HEADLINES[result] ?? 'Game ended',
      reason: `by ${termination.replace(/([A-Z])/g, ' $1').toLowerCase()}`,
      pgn: this.currentGame.pgn(resultToken(winner), players),
      onRematch: () => void this.rematch(view),
    });
  }

  /**
   * #179: Rematch sends the same opponent a new invite with the colours swapped and the same
   * clock, through the invite flow (#68), then shows it so its link can be copied (#224).
   */
  async rematch(view) {
    const source = this.store;
    if (!source || this.rematching) {
      return;
    }
    this.rematching = true;
    const result = await source.sendInvite(
      view.opponentDid,
      opposite(view.myColor),
      view.timeControl ?? undefined,
    );
    this.rematching = false;
    if (source !== this.store) {
      return;
    }
    if (!result.ok) {
      this.showListNotice(`Could not send the rematch: ${result.error}.`);
      return;
    }
    this.open(result.gameId);
    this.showListNotice('Rematch invite sent. Use Copy invite link to send it to your opponent.');
  }

  /** Resign (#117) is enabled while the game is going on and no resignation is being saved. */
  renderResign(view) {
    const button = el('resign');
    button.disabled = !view?.canResign || this.resigningId === view.gameId;
    if (button.disabled) {
      this.resignConfirm.reset();
    }
  }

  /**
   * Resigns the selected game after the second click (#117, #154), with the store's resign()
   * from #175, as the demo page does. A failed write says why in the status line.
   */
  async resign() {
    const id = this.selectedId;
    const source = this.store;
    const view = source?.get(id);
    if (!view?.canResign || this.resigningId === id) {
      return;
    }
    this.resigningId = id;
    this.premoves?.clear();
    this.renderResign(view);
    const result = await source.resign(id);
    if (this.resigningId === id) {
      this.resigningId = '';
    }
    if (source !== this.store || id !== this.selectedId) {
      return; // another game is shown now
    }
    const latest = source.get(id);
    if (latest) {
      this.renderGame(latest);
    }
    if (!result.ok) {
      el('game-status').textContent = `Could not resign: ${result.error}.`;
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

  /** My color on my turn; on theirs too when premoves are on, so I can queue them. */
  movableColor(view, display) {
    const theirTurn = this.premoves && view.phase === 'theirTurn' && !display.flagged;
    return display.movableColor ?? (theirTurn ? view.myColor : undefined);
  }

  /**
   * Premoves (#139): once the opponent's move lands, the first queued move is taken to play if
   * it's still legal (through move(), like any online move). On their turn, and while a move
   * is being sent, the queue waits. It is dropped when the game can't be played on (not started,
   * ended, or a clock has run out, #65), or my last move failed to send or was rejected by the opponent, as the rest was built
   * on it.
   */
  takePremove(view, display) {
    if (!this.premoves || view.phase === 'theirTurn' || view.phase === 'sending') {
      return null;
    }
    if (view.phase !== 'myTurn' || view.error || view.rejection || display.flagged) {
      this.premoves.clear();
      this.scheduled = null;
      return null;
    }
    return this.premoves.next(this.currentGame);
  }

  /** Draws the selected game again, e.g. after its queued premoves are dropped. */
  redraw() {
    const view = this.store?.get(this.selectedId);
    if (view) {
      this.renderGame(view);
    }
  }

  select(id) {
    const view = this.store?.get(id);
    if (!view) {
      return;
    }
    this.selectedId = id;
    this.resignConfirm.reset(); // a half-armed Resign belongs to the game it was armed in
    this.gameOver?.close(); // a finished game's panel doesn't stay over another game (#179)
    const url = new URL(location.href);
    url.searchParams.set('game', id);
    history.replaceState(history.state, '', url);
    this.positionKey = '';
    if (this.dialog.open) {
      this.dialog.close();
    }
    this.ground.cancelMove();
    this.premoves?.clear(); // premoves belong to the game they were made in
    this.scheduled = null;
    this.ground.set({ orientation: view.myColor });
    this.renderGame(view);
    this.renderList();
  }

  /**
   * #179: opens a game the store may not have yet, like a rematch invite just sent: onChange()
   * shows it when it arrives, as for a game in the URL after a reload.
   */
  open(id) {
    if (this.store?.get(id)) {
      this.select(id);
      return;
    }
    this.resignConfirm.reset();
    this.gameOver?.close();
    this.deselect();
    this.selectedId = id;
    const url = new URL(location.href);
    url.searchParams.set('game', id);
    history.replaceState(history.state, '', url);
    el('game-status').textContent = 'Waiting for the selected game…';
    this.renderList();
  }

  onChange(id) {
    const view = this.store?.get(id);
    // The store only reports games it has, so no view means this one was just dropped (#225), not
    // that the game in the URL is still loading.
    if (id === this.selectedId && !view) {
      this.deselect();
    }
    if (id === this.selectedId && view) {
      if (!this.currentGame) {
        this.ground.set({ orientation: view.myColor });
      }
      this.renderGame(view);
    }
    this.renderList();
  }

  /** Back to no game selected, when the selected invite was cancelled here or in another tab. */
  deselect() {
    this.selectedId = '';
    const url = new URL(location.href);
    url.searchParams.delete('game');
    history.replaceState(history.state, '', url);
    this.ground.cancelMove();
    this.premoves?.clear();
    this.scheduled = null;
    this.resetGame();
    el('game-format').textContent = NO_TIME_LIMIT;
    el('game-status').textContent = CHOOSE_GAME;
  }

  /**
   * @param {string} from
   * @param {string} to
   * @param {string} [premovePromotion] - Set for a premove, which promotes without asking.
   */
  async move(from, to, premovePromotion = '') {
    const view = this.store?.get(this.selectedId);
    if (!view || !this.currentGame || view.phase !== 'myTurn') {
      if (view) {
        this.renderGame(view);
      }
      return;
    }
    const key = this.positionKey;
    const id = this.selectedId;
    this.resignConfirm.reset(); // my own move cancels a half-armed Resign
    let promotion = premovePromotion;
    if (!promotion && this.currentGame.isPromotion(from, to)) {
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
    clearInterval(this.timer);
    this.lifecycle += 1;
    this.store?.stop();
    this.store = undefined;
    this.session = undefined;
    this.offeredAt = '';
    this.drawingId = '';
    this.resigningId = '';
    this.resetGame();
  }

  /** Empties the board, the move list, the player cards and the game's buttons. */
  resetGame() {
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
    this.renderDraw(undefined);
    this.renderResign(undefined);
    el('opponent-name').textContent = 'Opponent';
    el('opponent-detail').textContent = 'Waiting for a game';
    el('player-detail').textContent = 'Waiting for a game';
    el('opponent-status').textContent = '';
    el('player-status').textContent = '';
    this.flagged = null;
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
      this.nameOf(restored.sub); // so my name, not my DID, is ready for Copy PGN (#179)
      if (this.headerAvatar) {
        void loadAvatar(this.headerAvatar, restored.sub);
      }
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
        : CHOOSE_GAME;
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
    if (this.headerAvatar) {
      this.headerAvatar.textContent = '?';
    }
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
  el('game-format').textContent = NO_TIME_LIMIT;
  onSessionDeleted((sub) => page.sessionDeleted(sub));
  el('offer-draw').addEventListener('click', () => void page.draw());
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      page.stop();
    }
  });
  void page.start();
  page.timer = setInterval(() => page.tick(), 100); // the clocks of a timed game (#65)
  return page;
}
