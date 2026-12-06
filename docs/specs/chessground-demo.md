# Chessground Demo Spec

- **Issue:** #12
- **Status:** Draft
- **Date:** 2026-11-09
- **Related:** #10 and #13 (comparison with our own board), [ADR 0004](../adr/0004-chessground-demo-testing.md) (testing)

## What we're building

A small chess page built on [chessground](https://github.com/lichess-org/chessground), using our own engine for the rules. Either two people share one browser, or one person plays our Stockfish bot. Both modes play a full game against a clock.

It exists so #13 can compare chessground with our own board rendering, so it stays simple.

| Included | Left out for now |
| :--- | :--- |
| Board with your side at the bottom | Draw offers |
| Legal moves highlighted, click or drag to move | Skins |
| Only legal moves allowed | Move list |
| Clock | Online play |
| Status line | |
| Choosing a promotion piece: queen, rook, bishop or knight | |
| Player vs Player, or the bot at four levels (Easy, Medium, Hard, Max) | |
| Play White or Play Black against the bot | |
| Start New Game and Resign buttons | |
| Sign in with Bluesky (shows who is signed in; not used by the game yet) | |

## What the page looks like

Player vs Player, playing White (`*` marks the selected button):

```
[ * Player vs Player ] [ Bot Easy ] [ Bot Medium ] [ Bot Hard ] [ Bot Max ]
[ * Play White ] [ Play Black ]
White to move            <- status line

Black   10:00
┌─────────────────┐
│                 │
│      board      │
│                 │
└─────────────────┘
White   10:00

[ Start New Game ] [ Resign ]
```

Against the easy bot, playing Black. The board flips so Black is at the bottom:

```
[ Player vs Player ] [ * Bot Easy ] [ Bot Medium ] [ Bot Hard ] [ Bot Max ]
[ Play White ] [ * Play Black ]
White to move            <- status line

White   10:00
┌─────────────────┐
│                 │
│      board      │
│                 │
└─────────────────┘
Black   10:00

[ Start New Game ] [ Resign ]
```

### Sign In Headers

#### Before Sign In 

Curly braces represent a text field.

```
Handle { alice.bsky.social } [ Sign in with Bluesky ]
```

#### After Sign In

```
Signed in as Alice (@alice.bsky.social) [Sign out]
```

## Who does what

Chessground only draws the board and handles clicks and drags. It doesn't know the rules of chess, so the rest is ours.

| File in `src/app/chessground-demo/` | Job |
| :--- | :--- |
| `index.html` | The page |
| `style.css` | Board size and layout |
| `main.js` | Connects the board, the game, the clock, and the page |
| `game.js` | The adapter. Knows the rules by using our own engine in `src/engine` |
| `clock.js` | Tracks each side's time. Knows nothing about the page |
| `testing/game.test.js`, `testing/clock.test.js` | Unit tests |
| `src/atproto/auth.js` | AT Protocol sign in. See `src/atproto/README.md` |
| `src/bot/stockfish.js` | The bot. Runs Stockfish in a Web Worker and returns a move for a FEN and level. See `src/bot/README.md` |

**Setup:** `@lichess-org/chessground` is a dependency and `vite` is a dev dependency. `npm run dev` and `npm run build` use the `vite.config.js` at the repo root, which builds this folder (see [Deployment](../deployment.md)). That config also serves the Stockfish files from `src/bot/assets/` at `/stockfish/`.

`vite.config.js` is responsible for generating the `client-metadata.json` file that is necessary for OAuth. We have no server or secret, so this file sits at a fixed URL and stands in for registering the app ahead of time. On their client, a user types in a handle into the sign in field, the OAuth library finds their server and tells it, "I'm `https://[SITE_URL]/client-metadata.json`." The server downloads the file and checks it, then shows the user the consent screen. When the user authorizes, the server sends them back to `https://[SITE_URL]]`.

`vite.config.js` also finds the app version from `package.json` and injects the value into the website's footer.

## The adapter (`game.js`)

`createGame(startFen)` returns a game object. Leave out the FEN to start from the normal starting position. `main.js` only touches the game through these functions:

| Function | What it gives back |
| :--- | :--- |
| `game.fen()` | The current position as a FEN string |
| `game.turn()` | `'white'` or `'black'` |
| `game.legalMoves()` | A `Map` of the current player's legal moves, such as `e2 → [e3, e4]`. Chessground's `movable.dests` uses this format |
| `game.isPromotion(from, to)` | Whether moving from `from` to `to` is a pawn promotion |
| `game.move(uci)` | Plays a move such as `e2e4` or `a7a8n`. Returns `{ ok: true, value: newFen }`, or `{ ok: false, error }` with the game unchanged |
| `game.status()` | `{ status, winner, drawReason, inCheck }` |

`status` and `drawReason` use the values already defined in `src/engine/types.js`. `winner` is `'white'`, `'black'`, or `null`.

**Promotion:** chessground moves the pawn before telling us, so `main.js` asks `game.isPromotion(from, to)` first. If it is a promotion, a dialog asks for Queen, Rook, Bishop or Knight, and the move is sent with that letter, such as `a7b8n`. Cancel or Esc puts the pawn back and the same player moves again. The dialog closes if the game ends while it is open. The bot's moves keep Stockfish's promotion letter. A move sent with no letter still becomes a queen.

**The game stays in memory** inside the adapter, rather than being rebuilt from a FEN each time. Threefold repetition needs earlier positions, which a FEN doesn't contain, so the adapter keeps the engine's game state (including `positionHistory`).

### Which engine function backs each method

`game.js` is the only file that imports `src/engine`.

| Function | Engine function |
| :--- | :--- |
| `createGame(fen)` | `createGame(fen)` |
| `fen()` | `GameStatetoFEN(state)` |
| `turn()` | `state.currentTurn` |
| `legalMoves()` | `legalMoves(state)`, grouped by starting square |
| `isPromotion(from, to)` | `legalMoves(state)` contains `from + to + 'q'` |
| `move(uci)` | `applyMove(state, uci)` |
| `status()` | `state.status`, `state.winner`, `state.drawReason`, and `isInCheck(state)` |

## The clock (`clock.js`)

**Rules**

- Each side gets 10 minutes, with no increment.
- Nothing runs until White's first move. Black's time starts after that move.
- After each move, the side that moved stops and the other side starts.
- A side that reaches 0:00 loses, and the board and clocks freeze.
- Time is worked out from timestamps, so a background tab can't make it drift.

**Functions**

| Function | What it does |
| :--- | :--- |
| `createClock({ initialSeconds, now })` | Makes a clock. `now` returns the current time in milliseconds, and tests pass a fake one |
| `clock.start(color)` | Starts counting down for `color`, and charges the time so far to the side that was running |
| `clock.stop()` | Freezes both sides |
| `clock.reset()` | Back to full time, not running |
| `clock.remaining(color)` | Milliseconds left, never below 0 |
| `clock.flagged()` | The side that ran out of time, or `null` |

`main.js` keeps the starting time in one constant, `INITIAL_SECONDS`. It redraws the times about every 100 ms and shows them as `m:ss`.

## What happens during a game

**Page load:** create a game and a clock in Player vs Player mode. The board shows the starting position, White is to move, and both clocks show 10:00 and aren't running.

**When a move is played,** by a person (through chessground's `movable.events.after`) or by the bot, `main.js` does the following:

1. Checks the clock. If time had already run out, the timeout wins and the move is discarded.
2. Plays the move with `game.move()`.
3. Redraws the board from `game.fen()`. Chessground doesn't know about en passant captures or promotions, so this is what makes them show up.
4. Updates the turn, legal moves, last-move highlight, and check highlight.
5. Stops the clock and freezes the board if `game.status()` says the game is over. Otherwise it starts the other side's clock.
6. Updates the status line.
7. In bot mode, if it's now the bot's turn, asks the bot for a move.

**Bot mode:** the person can only move their own pieces. On the bot's turn, `main.js` sends the FEN and level to `getBotMove`. If a new game started or the game ended while the bot was thinking, the bot's answer is ignored. The bot's clock runs while it thinks.

**Mode and color buttons:** choosing Player vs Player, a bot level, Play White, or Play Black starts a new game. Against the bot, the board turns so the person's side is at the bottom, and the bot moves first when the person plays Black. Player vs Player always has White at the bottom.

**Start New Game:** create a new game, reset the clock, and reset the board and status line. Keeps the current mode and color.

**Resign:** ends the game and the other side wins. In Player vs Player, the side to move resigns. Against the bot, the person resigns, even during the bot's turn.

**Chessground setup**

- Set `movable.free` to `false`. It defaults to `true`, which allows any move.
- Set `movable.color` to the side to move, and turn premoves off.
- Load `chessground.base.css`, `chessground.brown.css`, and `chessground.cburnett.css` from the package's `assets` folder.
- Give `.cg-wrap` a square size in `style.css`, because the base CSS doesn't set one.

## Sign in

The app's root page offers sign in or guest play. It calls `initAuth()` on load and sends the browser to the player's account provider and back. After sign in, it opens `home.html`, where the temporary home view restores the session and shows `Display Name (@handle)` (or the DID if the profile lookup fails) and a **Sign out** button. Guest play opens the demo with Bot Easy selected. The game itself doesn't use the session yet. The reasoning is in [ADR 0007](../adr/0007-atproto-oauth-sign-in.md). Attempting to sign out deletes the session, whether the revoke request succeeds or fails. Once the session is deleted, the user is signed out on any open tab.

## Status line

| Situation | Text |
| :--- | :--- |
| Game running | `White to move` / `Black to move` |
| In check | `White to move, in check` |
| Checkmate | `Checkmate. Black wins.` |
| Time ran out | `White wins on time.` |
| Stalemate | `Draw by stalemate.` |
| Threefold repetition | `Draw by threefold repetition.` |
| Fifty-move rule | `Draw by the fifty-move rule.` |
| Insufficient material | `Draw by insufficient material.` |
| Resigned | `Black wins by resignation.` |
| Bot error | `The bot failed to move. Start a new game.` |

## Testing

The testing decisions are in [ADR 0004](../adr/0004-chessground-demo-testing.md) and [ADR 0011](../adr/0011-playwright-e2e-tests.md).

**Unit tests** (`npm test`)

- **Clock:** starts full and not running, charges time to the right side, switches sides, stops, resets, flags at zero, and never goes below zero.
- **Auth:** `getProfile` returns the profile, throws on an HTTP error, and passes on a network failure (`src/atproto/testing/auth.test.js`, with `fetch` mocked).
- **Adapter:** 20 legal moves at the start, a legal move updates the FEN, an illegal move is rejected and changes nothing, a promotion with no letter gives a queen, promotion squares appear only once in `legalMoves()`, `isPromotion` tells a promotion from a normal move, promotion to a rook, bishop or knight (White, Black, and with a capture), and every ending in the status table except time.

**Automated browser tests** (`npm run test:e2e`)

Playwright starts the development server and plays the demo in Chromium (`e2e/demo.spec.js`). Each test starts from a new game in Player vs Player unless it says otherwise.

- **Board and clocks:** the starting position with White at the bottom and both clocks stopped at 10:00. Selecting a knight shows its legal squares, and dragging a pawn plays the move. Neither side can move out of turn. An illegal drag is rejected and the piece goes back. `1. e4` starts Black's clock and leaves White's at 10:00.
- **Special moves:** castling moves the rook too, en passant removes the captured pawn, and check shows `Black to move, in check` and highlights the king.
- **Game endings:** Fool's Mate shows `Checkmate. Black wins.` and the clocks stop. Resigning after `1. e4` shows `White wins by resignation.`, the clocks stop, and Black's pieces can no longer be selected. Threefold repetition is a draw. New Game after a checkmate resets the board, clocks and status line.
- **Promotion:** the picker promotes to a knight by mouse and by keyboard only (Tab, then Enter), and Cancel or Esc takes the move back.
- **Against Stockfish:** with Bot Easy the bot replies and the player can move again. With Play Black the board turns, the bot plays White's first move, and White's pieces can't be selected.

The resign test is the one that proves the board freezes. After checkmate the losing side has no legal moves anyway, so the checkmate test only proves that the clocks stop.

**Manual browser checks** (`npm run dev`)

These checks are not automated because they need a code change, real waiting, a race with the bot, or a real PDS. Start each check from a new game unless it says otherwise.

- [ ] Timeout during promotion: set `INITIAL_SECONDS` to 30, reach the promotion, and leave the dialog open. The dialog closes, the pawn goes back, and the board freezes. Change it back afterward.
- [ ] Timeout: set `INITIAL_SECONDS` to 5, play one move for White, and wait. The status says `White wins on time.` Change it back afterward.
- [ ] Background tab: play one move, switch tabs for 30 seconds, and come back. About 30 seconds should be gone.
- [ ] Bot Max, Play White: the bot's clock runs while it thinks.
- [ ] Bot Max: start a game, then press Start New Game while the bot is thinking. The new board stays at the starting position.
- [ ] Resign against the bot while it's thinking: the bot's side wins and the bot's answer doesn't appear on the board.
- [ ] Sign in with a Bluesky handle: after approving at the PDS you return to the page, and it shows your name and handle with a Sign out button.
- [ ] Refresh the page while signed in: you stay signed in.
- [ ] Sign out: the handle form comes back. A bad handle shows `Sign in failed: ...` in the page.
- [ ] Sign out: Signing out in one tab signs out of every open tab without reloading any of them.
- [ ] Before a release, play one short game in Firefox or Safari, since the automated tests run only in Chromium.

**Writing a browser test**

- Read the board with the helpers in `e2e/board.js`. Chessground redraws on the next animation frame, so the status line can change before the board does. It also hides highlight squares it no longer needs (`display: none`) instead of removing them. `markedSquares` handles both.
- A check that something does not happen proves nothing if it could not happen anyway. Set up a position where it would happen without the code under test.
- To confirm that a new test catches the bug it is meant to catch, break that code in `main.js` on purpose, make sure the test fails, and then undo the change.

## Before deploying or comparing

- **Deploying:** the deploy job from [ADR 0006](../adr/0006-deploy-to-github-pages.md) now builds this demo. chessground and Stockfish are GPL-3.0 and this repo is ISC, so licensing still needs to be settled in #13.
- **Comparing:** this demo includes our engine, the bot, and a clock, so #13 needs to compare like with like.
