// The "Your online games" list on the Play screen: one button per game, plus Copy invite link
// (#224) and Cancel invite (#225) for open invites. Split out of onlinePage.js, which owns the
// board and the selected game; this file only draws the list and runs its two invite actions.
import { inviteLink } from '../../atproto/records.js';
import { createConfirmButton } from '../board/confirmButton.js';

const el = (id) => document.getElementById(id);

/** The list's words for a game's phase. */
function phaseText(phase) {
  if (phase === 'myTurn') {
    return 'Your move';
  }
  if (phase === 'theirTurn') {
    return 'Their move';
  }
  return phase === 'waiting' ? 'Invite not accepted yet' : phase;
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
    /** The open invite whose link was just copied (#224), and what the list says about it. */
    copiedId: '',
    notice: '',
    copiedTimer: undefined,
    render: () => render(list),
    notify: (text) => notify(list, text),
  };
  return list;
}

/** Redraws the list, keeping the keyboard focus on the same game or button. */
function render(list) {
  const { page } = list;
  const node = el('online-games-list');
  const focused = document.activeElement?.dataset ?? {};
  const games = page.store?.list() ?? [];
  const cancelButtons = new Map();
  node.replaceChildren();
  for (const view of games) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.gameId = view.gameId;
    button.textContent = `${page.nameOf(view.opponentDid)} · ${phaseText(view.phase)}`;
    if (view.gameId === page.selectedId) {
      button.setAttribute('aria-current', 'true');
    }
    button.addEventListener('click', () => page.select(view.gameId));
    const item = document.createElement('li');
    item.append(button);
    if (view.phase === 'waiting') {
      item.append(copyInviteButton(list, view));
    }
    if (view.canCancel) {
      // The same element across redraws, so a redraw doesn't undo the first click.
      const cancel = list.cancelButtons.get(view.gameId) ?? cancelInviteButton(list, view.gameId);
      // A title, not an aria-label: that would hide the confirm label from screen readers.
      cancel.title = `Invite to ${page.nameOf(view.opponentDid)}`;
      cancelButtons.set(view.gameId, cancel);
      item.append(cancel);
    }
    node.append(item);
  }
  list.cancelButtons = cancelButtons; // forgets the buttons of invites that can't be cancelled
  restoreFocus(list, node, focused);
  if (games.length) {
    el('online-message').textContent = list.notice;
  }
}

/** Focuses the redrawn button that stands for the one focused before, given its dataset. */
function restoreFocus(list, node, { gameId, copyId, cancelId }) {
  const find = (name, id) => node.querySelector(`[data-${name}-id="${CSS.escape(id)}"]`);
  if (copyId) {
    find('copy', copyId)?.focus();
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

/**
 * #224: a button that copies an open invite's link again, e.g. after the invite dialog was
 * closed. The link is rebuilt from the game ID, the same one the dialog showed.
 */
function copyInviteButton(list, view) {
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'copy-invite';
  copy.dataset.copyId = view.gameId;
  copy.textContent = list.copiedId === view.gameId ? 'Copied' : 'Copy invite link';
  copy.setAttribute('aria-label', `Copy the invite link for ${list.page.nameOf(view.opponentDid)}`);
  copy.addEventListener('click', () => void copyInvite(list, view.gameId));
  return copy;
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
    list.notify('Invite link copied.');
    clearTimeout(list.copiedTimer);
    list.copiedTimer = setTimeout(() => {
      list.copiedId = '';
      list.notify('');
    }, 2000);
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
  // The timer of a link copied a moment ago would otherwise clear these messages.
  const say = (text) => {
    clearTimeout(list.copiedTimer);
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
