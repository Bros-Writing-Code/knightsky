# E2E tests

Browser tests that open the app in Chromium and use it like a player. Run them with
`npm run test:e2e`; the decision to use Playwright is
[ADR 0011](../docs/adr/0011-playwright-e2e-tests.md). No test reaches a real server: requests
that leave the dev server are refused, or answered by the test.

| File | What it covers |
| :--- | :--- |
| `play-bot.spec.js` | The game against the computer on the Play screen |
| `play-board.spec.js` | Board behaviour on the Play screen: in a computer game with scripted replies, castling, en passant, check and can't-move feedback, material, the promotion picker, checkmate, the game-over panel's focus and Resign's reset; with two players, moving out of turn and threefold repetition |
| `signed-out.spec.js` | The sign-in form, and pages that send signed-out visitors to sign in |
| `invite.spec.js` | Opening an invitation link while signed out |
| `my-games.spec.js` | My games while signed in: the profile picture, the live and correspondence lists, live clocks, and loading problems |
| `profile.spec.js` | The Profile page while signed in: the pictures, the finished games and their counts, downloads, Refresh, the player's data, and Sign out |
| `online-invites.spec.js` | Sending a challenge from My games, the opponent accepting it, Copy invite link, Cancel invite (in one tab and another, and after the opponent accepted), and accepting an invitation while signed in |
| `online-play.spec.js` | Online games on the Play page: moves both ways, rejected records both ways, the game list, Resign, draw offers both ways, declining by moving, and running out of time both ways |
| `board.js` | Helpers for reading and moving pieces on the board |
| `signedIn.js` | The faked signed-in account (see below) |
| `fakeBot.js` | A scripted stand-in for Stockfish, so a computer game follows a known line |
| `fakeServer.js` | The fake server and Jetstream feed behind the signed-in account (see below) |
| `games.js` | Game records, and Bob, the opponent the tests play |

## The faked signed-in account

A real sign-in sends the browser to the player's server to type a password, so the signed-in
tests use `signedIn.js` instead. It swaps in a stand-in for `src/atproto/auth.js` whose
`initAuth()` returns a session for a made-up account, and it answers every request that session
makes: the account lookup, a fake server holding the game records each test chooses, and the Bluesky
profiles. The live-update connection (Jetstream) goes to the fake server's feed. Signing out is remembered 
for the tab, so the next page finds nobody signed in. The rest of the app runs as it does for a real 
player.

This works only with the dev server, which serves `auth.js` as a file of its own.

## The fake server and the opponent

`fakeServer.js` is one server for every player's records ([ADR 0019](../docs/adr/0019-fake-server-accepts-writes-e2e.md)).
It answers reads, and the signed-in player's `createRecord`, `putRecord` and `deleteRecord`,
with `swapRecord` checked as a real server does. Every change goes out on the fake Jetstream feed
to each open page, so the page hears its own writes and the opponent's moves the way it would for
real. `signInAsPlayer` returns the server: a test reads what the page wrote with `server.get()`,
`server.list()` and `server.writes`, and passes the same server to a second page for a second
tab. To change the server without telling the pages, set `server.records` directly.

`games.js` builds game records and plays Bob, the opponent: `Opponent.accept()`, `play()`,
`offerDraw()`, `acceptDraw()` and `resign()` write Bob's own record, with positions from our
engine. The page checks each of Bob's records as it would a real opponent's.

## Not covered yet

- **Opening a cancelled invite's link while signed in** (only signed out is covered), and
  **signing in from the invitation page**, which leaves for the player's real server.
- **Premoves on the opponent's turn**, and that Undo, Hint, Custom Elo and New game are hidden in
  online games (the "Online" items of the [Play screen checklist](../docs/specs/play-screen.md)).
- **Rematch** from the game-over panel of an online game.
- **Server problems during play:** rate limits, a write that fails, and the feed reconnecting.

## Left to hand-testing

- Positions that depend on the computer's replies: en passant against it and threefold
  repetition.
- Sounds, the look (font, colours), and VoiceOver.

## To check

- **Focus after the game-over panel on the Play screen:** Escape or Close should put focus back,
  but Resign, where focus would go, is disabled once the game ends. Check it by hand before
  writing a test.

