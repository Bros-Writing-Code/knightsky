// The "Your online games" list on the Play screen: one button per game, and above it a card for
// the selected game when it is an open invite (#257), with Copy invite link (#224) and Cancel
// invite (#225). Split out of onlinePage.js, which owns the board and the selected game; this
// file only draws the list and the card and runs the two invite actions.
import { inviteLink } from '../../atproto/records.js';
import { createConfirmButton } from '../board/confirmButton.js';
import { avatarColor } from './avatar.js';

const COPY_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V6a2 2 0 0 1 2-2h9"></path></svg>';
const MESSAGE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path><path d="M8 10h.01"></path><path d="M12 10h.01"></path><path d="M16 10h.01"></path></svg>';

const el = (id) => document.getElementById(id);

const RESULTS = { win: 'You won', loss: 'You lost', draw: 'Draw' };

/** The short status on a game's row (#257), e.g. "Your move" or "Waiting for Bob". */
function statusText(view, opponentName) {
  if (view.phase === 'myTurn') {
    return 'Your move';
  }
  if (view.phase === 'theirTurn') {
    return 'Their move';
  }
  if (view.phase === 'sending') {
    return 'Sending…';
  }
  if (view.phase === 'waiting') {
    // Waiting for an invite of theirs that I accepted means their game record isn't read yet.
    return view.openInvite || view.refused
      ? `Waiting for ${firstWord(opponentName)}`
      : 'Accepted, starting…';
  }
  return RESULTS[view.outcome?.result] ?? 'Ended';
}

/** "Bob" from "Bob Example"; a handle or DID stays whole. */
function firstWord(name) {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Correspondence" for an untimed game, else e.g. "Live · 3+2". */
function paceText(timeControl) {
  if (!timeControl) {
    return 'Correspondence';
  }
  return `Live · ${timeControl.initialMs / 60000}+${timeControl.incrementMs / 1000}`;
}

/**
 * An element with a class and children; strings become text, so player names stay text.
 * @param {string} tag
 * @param {string} className
 * @param {(Node | string)[]} [children]
 */
function part(tag, className, children = []) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

/** A fixed SVG from this file (never player text) in a span. */
function icon(className, svg) {
  const node = part('span', className);
  node.innerHTML = svg;
  return node;
}

/** A player's letter avatar, coloured as on My games. */
function avatar(player) {
  const node = part('span', 'list-avatar', [
    (player.name.replace(/^@/, '').charAt(0) || '?').toUpperCase(),
  ]);
  node.setAttribute('aria-hidden', 'true');
  node.style.background = avatarColor(player.handle || player.name);
  return node;
}

/**
 * Creates the online games list.
 *
 * @param {object} page The online page: its `store`, `selectedId`, `nameOf(did)` and
 *   `select(id)` are read when the list is drawn, so they may change between draws.
 * @param {{ say(text: string): void }} announcer Reads the armed Cancel invite button out (#225).
 */
export function createOnlineList(page, announcer) {
  const list = {
    page,
    announcer,
    /** The Cancel invite button of each invite that can be cancelled, by game ID (#225). */
    cancelButtons: new Map(),
    /** The open invite whose link was copied (#224), and what the list says (a status line). */
    copiedId: '',
    notice: '',
    /** The rematch invite just sent (#179), whose card says "Rematch with" (#257). */
    rematchId: '',
    /** Whether Copy invite link should take the focus once the invite's card is drawn. */
    focusCopyNext: false,
    render: () => render(list),
    notify: (text) => notify(list, text),
    focusCopy: () => {
      list.focusCopyNext = true;
      render(list);
    },
  };
  return list;
}

/** Redraws the list and the invite card, keeping the keyboard focus on the same button. */
function render(list) {
  const { page } = list;
  const node = el('online-games-list');
  const focused = document.activeElement?.dataset ?? {};
  const games = page.store?.list() ?? [];
  node.replaceChildren();
  for (const view of games) {
    const player = page.playerOf(view.opponentDid);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.gameId = view.gameId;
    const detail = player.handle
      ? `@${player.handle} · ${paceText(view.timeControl)}`
      : paceText(view.timeControl);
    const status = statusText(view, player.name);
    // One label for screen readers, since the row's parts would otherwise run together.
    button.setAttribute(
      'aria-label',
      `${page.nameOf(view.opponentDid)} · ${paceText(view.timeControl)} · ${status}`,
    );
    button.append(
      avatar(player),
      part('span', 'game-text', [part('strong', '', [player.name]), part('span', '', [detail])]),
      part('span', `game-chip ${view.phase}`, [status]),
    );
    if (view.gameId === page.selectedId) {
      button.setAttribute('aria-current', 'true');
    }
    button.addEventListener('click', () => page.select(view.gameId));
    const item = document.createElement('li');
    item.append(button);
    node.append(item);
  }
  el('online-list-label').hidden = !games.length;
  renderInviteCard(list, page.store?.get(page.selectedId));
  restoreFocus(list, node, focused);
  if (list.focusCopyNext && list.copyButton) {
    list.focusCopyNext = false;
    list.copyButton.focus();
  }
  if (games.length) {
    el('online-message').textContent = list.notice;
  }
}

/**
 * #257: the selected game's card while it is my invite that nobody accepted yet. It says the
 * invite is not sent, since only its link reaches the opponent, and makes copying the link the
 * main action; once copied, it says to send it.
 */
function renderInviteCard(list, view) {
  const card = el('online-invite');
  list.copyButton = null;
  // Only my own invite has a link to send, not theirs that I accepted (PR 267 review).
  if (!view?.openInvite) {
    if (list.copiedId && list.copiedId !== view?.gameId) {
      list.copiedId = '';
    }
    card.hidden = true;
    card.replaceChildren();
    list.cancelButtons = new Map(); // forgets a half-armed Cancel of another invite
    return;
  }
  const player = list.page.playerOf(view.opponentDid);
  const first = firstWord(player.name);
  const terms = `You play ${view.myColor === 'white' ? 'White' : 'Black'} · ${paceText(view.timeControl)}`;
  const copied = list.copiedId === view.gameId;
  const title = copied
    ? `Link copied! Now send it to ${first}`
    : `${list.rematchId === view.gameId ? 'Rematch with' : 'Invite to'} ${player.name}`;
  const head = part('div', 'invite-head', [
    copied ? icon('invite-icon', MESSAGE_ICON) : avatar(player),
    part('span', 'game-text', [part('strong', '', [title]), part('span', '', [terms])]),
  ]);
  if (!copied) {
    head.append(part('span', 'game-chip not-sent', ['Not sent yet']));
  }
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = copied ? 'copy-invite' : 'copy-invite primary';
  copy.dataset.copyId = view.gameId;
  if (copied) {
    copy.append('Copy again');
  } else {
    copy.append(icon('button-icon', COPY_ICON), 'Copy invite link');
  }
  copy.addEventListener('click', () => void copyInvite(list, view.gameId));
  list.copyButton = copy;
  const actions = part('div', copied ? 'invite-actions two' : 'invite-actions', [copy]);
  const cancelButtons = new Map();
  if (view.canCancel) {
    // The same element across redraws, so a redraw doesn't undo the first click.
    const cancel = list.cancelButtons.get(view.gameId) ?? cancelInviteButton(list, view.gameId);
    // A title, not an aria-label: that would hide the confirm label from screen readers.
    cancel.title = `Invite to ${list.page.nameOf(view.opponentDid)}`;
    cancelButtons.set(view.gameId, cancel);
    actions.append(cancel);
  }
  list.cancelButtons = cancelButtons;
  card.replaceChildren(head, actions);
  card.hidden = false;
}

/** Focuses the redrawn button that stands for the one focused before, given its dataset. */
function restoreFocus(list, node, { gameId, copyId, cancelId }) {
  const find = (name, id) => node.querySelector(`[data-${name}-id="${CSS.escape(id)}"]`);
  if (copyId) {
    list.copyButton?.focus();
  } else if (gameId || cancelId) {
    // While a cancel (#225) is being saved its button is gone, so the game itself gets the focus;
    // once the game is dropped, the first one in the list does.
    const same = list.cancelButtons.get(cancelId) ?? find('game', gameId ?? cancelId);
    (same ?? node.querySelector('button'))?.focus();
  }
}

/** A message under "Your online games" (a status region, so screen readers hear it). */
function notify(list, text) {
  list.notice = text;
  el('online-message').textContent = text;
  render(list);
}

/** Copies an open invite's link; if the clipboard can't be used, shows the link to copy. */
async function copyInvite(list, gameId) {
  let link;
  try {
    link = inviteLink(gameId);
  } catch {
    list.notify('This game has no invite link.');
    return;
  }
  try {
    await navigator.clipboard.writeText(link);
    list.copiedId = gameId;
    list.notify(''); // the card now says the link is copied (#257)
    list.announcer.say('Invite link copied.');
  } catch {
    list.notify(`Copy this invite link: ${link}`);
  }
}

/** #225: a two-click button that cancels an invite nobody accepted yet. */
function cancelInviteButton(list, gameId) {
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'cancel-invite';
  cancel.dataset.cancelId = gameId;
  createConfirmButton(cancel, {
    label: 'Cancel invite',
    confirmLabel: 'Confirm cancel?',
    onArm: () => list.announcer.say('Confirm cancel? Press again to cancel the invite.'),
    onConfirm: () => void cancelInvite(list, gameId),
  });
  return cancel;
}

/** Cancels an invite (#225). The page's onChange() takes the game off; this says how it went. */
async function cancelInvite(list, gameId) {
  const source = list.page.store;
  if (!source) {
    return;
  }
  const say = (text) => {
    list.copiedId = '';
    list.notify(text);
  };
  say('Cancelling the invite…');
  const result = await source.cancelInvite(gameId);
  if (source !== list.page.store) {
    return; // signed out meanwhile
  }
  say(result.ok ? 'Invite cancelled.' : `Could not cancel the invite: ${result.error}.`);
}
