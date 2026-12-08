# E2E tests

Browser tests that open the app in Chromium and use it like a player. Run them with
`npm run test:e2e`; the decision to use Playwright is
[ADR 0011](../docs/adr/0011-playwright-e2e-tests.md). No test reaches a real server: requests
that leave the dev server are refused, or answered by the test.

| File | What it covers |
| :--- | :--- |
| `demo.spec.js` | The Chessground demo in Player vs Player: special moves, endings, resign, the game-over panel, promotion, flip and settings |
| `play-bot.spec.js` | The game against the computer on the Play page |
| `signed-out.spec.js` | The sign-in form, and pages that send signed-out visitors to sign in |
| `invite.spec.js` | Opening an invitation link while signed out |
| `my-games.spec.js` | My games while signed in: the profile picture, the live and correspondence lists, and loading problems |
| `profile.spec.js` | The Profile page's pictures while signed in |
| `board.js` | Helpers for reading and moving pieces on the board |
| `signedIn.js` | The faked signed-in account (see below) |


## The faked signed-in account

A real sign-in sends the browser to the player's server to type a password, so the signed-in
tests use `signedIn.js` instead. It swaps in a stand-in for `src/atproto/auth.js` whose
`initAuth()` returns a session for a made-up account, and it answers every request that session
makes: the account lookup, a fake server holding the game records each test chooses, and the
Bluesky profiles. The live-update connection (Jetstream) opens but sends nothing. The rest of the
app runs as it does for a real player.

The fake server only answers reads, so it can't test anything that writes a record. It works only
with the dev server, which serves `auth.js` as a file of its own.

# E2E tests: not covered yet

What the browser tests in this folder don't check yet, and why. Run them with
`npm run test:e2e`; the decision to use Playwright is [ADR 0011](../docs/adr/0011-playwright-e2e-tests.md).

### Needs a fake server that accepts writes

- **Invites (#224, #225):** sending an invite, Copy invite link, Cancel invite with two clicks, the
  invite leaving the list in other tabs, and opening a cancelled invite's link.
- **Accepting an invitation:** signing in from the invitation page and landing in the game.
- **Online play** (`/play.html`, the "Online" items of the
  [Play screen checklist](../docs/specs/play-screen.md)): the game list, moves reaching the
  opponent, premoves on the opponent's turn, Offer draw and Accept draw, Resign, and no Undo, Hint,
  Custom Elo or New game.

### Can be done with the current setup

- **The rest of the Profile page:** the game counts, the recent-games table, Refresh, Download,
  and Sign out.
- **Live clocks on My games** in timed games.

### Needs the fake clock

- **Timeouts and a background tab against the computer:** a 1+0 game running out, and the clock
  after 30 seconds in another tab. Playwright's `page.clock` can skip ahead instead of waiting.

## Left to hand-testing

- Positions that depend on the computer's replies: en passant against it and threefold
  repetition.
- Sounds, the look (font, colours), and VoiceOver.

## To check

- **Focus after the game-over panel on the Play screen:** Escape or Close should put focus back,
  but Resign, where focus would go, is disabled once the game ends. Check it by hand before
  writing a test.

