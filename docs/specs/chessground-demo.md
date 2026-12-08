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
| Clock | |
| Status line | |
| Choosing a promotion piece with a picker on the board, like lichess | |
| Player vs Player, or the bot at four levels (Easy, Medium, Hard, Max) or any Elo from 1320 to 3190 | |
| Captured pieces and material lead, readable coordinates and the opening name (#95) | |
| Undo and premoves against the bot (#95) | |
| Feedback when a piece can't move (check or pin), move sounds, a game-over panel with Rematch, flip board, hints against the bot, time control choice, two-click resign (#95) | |
| Play White or Play Black against the bot | |
| Start New Game and Resign buttons | |
| Back to sign in link (sign in itself is on the root page) | |
| Online games of the signed-in player (see [Online games](#online-games)) | Draw buttons (#116), ending an online game on time (#178) |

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

### Header

```
Back to sign in
```

When a session is restored, **Your online games** follows the link (see [Online games](#online-games)).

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
| `src/app/online/` | The online games store. It referees with `respondToOpponent()` from `src/atproto/respond.js`. See [ADR 0010](../adr/0010-online-games-store.md) |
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
| `game.undo(plies)` | Takes back the last `plies` moves. Returns `false`, changing nothing, if fewer were played |
| `game.moves()` / `game.lastMove()` | Every move played so far in UCI, and the last one |
| `game.states()` | Every engine game state from the start to now, for the captured pieces in `src/app/board/material.js` |

`status` and `drawReason` use the values already defined in `src/engine/types.js`. `winner` is `'white'`, `'black'`, or `null`.

**Promotion:** chessground moves the pawn before telling us, so `main.js` asks `game.isPromotion(from, to)` first. If it is a promotion, a column of pieces drops from the promotion square (queen, knight, rook, bishop, then ✕), and the move is sent with the chosen letter, such as `a7b8n`. ✕, Esc or a click elsewhere on the board puts the pawn back and the same player moves again. The picker closes if the game ends while it is open. It lives in `src/app/board/promotion.js` so the online Play screen can reuse it. The bot's moves keep Stockfish's promotion letter. A move sent with no letter still becomes a queen.

**The game stays in memory** inside the adapter, rather than being rebuilt from a FEN each time. Threefold repetition needs earlier positions, which a FEN doesn't contain, so the adapter keeps the engine's game state (including `positionHistory`).

### Which engine function backs each method

`game.js` is the only file in this folder that imports `src/engine`.

| Function | Engine function |
| :--- | :--- |
| `createGame(fen)` | `createGame(fen)` |
| `loadGame(pgn)` | `replayPGN(pgn)` |
| `lastMove()` | `moveToUCI` of the last entry in `state.moveHistory` |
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

`main.js` takes the starting time and increment from the chosen time control (`timeControl.js`). It redraws the times about every 100 ms and shows them as `m:ss`.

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

**Bot mode:** the person can only move their own pieces. On the bot's turn, `main.js` sends the FEN and level to `getBotMove`. If a new game started, the game ended or the person pressed Undo while the bot was thinking, the bot's answer is ignored. The bot's clock runs while it thinks.

**Premoves (bot mode):** on the bot's turn the person can queue one move. Chessground plays it right after the bot's reply if it is still legal, and drops it quietly if not. Undo, a new game and the end of the game clear it.

**Undo (bot mode):** takes back the person's last move and the bot's reply, so it is the person's turn again (only the person's move if the bot is still thinking). It never goes back past the person's first move, and isn't offered after a resignation or a loss on time. Both clocks go back to their times before the undone moves.

**Bot Elo:** the Bot Elo button plays Stockfish at the slider's Elo, shown as approximate ("vs Stockfish ≈1800") because it isn't on the lichess or chess.com scale. A new Elo applies to the next game, or at once before the first move; it no longer restarts a game in progress. The choice is kept for the browser session.

**Can't-move feedback:** picking up a piece that can't move because the king is in check or the piece is pinned blinks the king's square red and gives the board a small shake (no shake with reduced motion). The engine's `whyNoMoves()` tells a pinned piece from one that is just blocked. A pinned piece that can still move along the pin line does not blink.

**Sounds:** move, capture, check, castle, promotion, game end and low time (once per side under 10 s, and again if an undo takes the clock back above 10 s; against the bot only my clock beeps), as short Web Audio tones. The Sound button mutes them for the session.

**Game over:** a panel over the board gives the result and reason, with Rematch (same mode and bot strength, colors swapped; in Player vs Player, Rematch is the same as New game), Copy PGN and Close (or Esc).

**Flip board:** the button or the F key turns the board; each player's row (name, clock, material) follows its side, and a selected piece stays selected. Playing Black against the bot now also puts Black's row at the bottom.

**Hint (bot mode):** on my turn, Hint shows Stockfish's best move (full strength, 0.5 s) as a blue arrow, which clears after my move, an undo, a new game or the end of the game. The button counts hints used.

**Time control:** 1+0, 3+0, 3+2, 5+0, 10+0 (default), 15+10 or no clock, remembered for the session. The side that just moved gets the increment. A change applies to the next game, or at once before the first move; it no longer restarts a game in progress.

**Resign** takes two clicks: the first shows "Confirm resign?" for 3 seconds, and my own move cancels it (the bot's reply doesn't).

**Shared board features** in `src/app/board/`, so the online Play screen can reuse them: `material.js` (the pieces each side captured and "+N" for the side ahead), `coordinates.js` (chess.com-style coordinates; Chessground's own are turned off), and `promotion.js`. The opening name comes from the engine's `openingAfterMoves()`, with the opening book loaded after the board so it isn't part of the first page load.

**Mode and color buttons:** choosing Player vs Player, a bot level, Play White, or Play Black starts a new game. Against the bot, the board turns so the person's side is at the bottom, and the bot moves first when the person plays Black. Player vs Player always has White at the bottom.

**Start New Game:** create a new game, reset the clock, and reset the board and status line. Keeps the current mode and color.

**Resign:** ends the game and the other side wins. In Player vs Player, the side to move resigns. Against the bot, the person resigns, even during the bot's turn.

**Chessground setup**

- Set `movable.free` to `false`. It defaults to `true`, which allows any move.
- Set `movable.color` to the side to move (against the bot, always the person's side, so moves on the bot's turn become premoves). Premoves are on only against the bot.
- Set `coordinates` to `false`: `src/app/board/coordinates.js` draws bigger ones.
- Load `chessground.base.css`, `chessground.brown.css`, and `chessground.cburnett.css` from the package's `assets` folder.
- Give `.cg-wrap` a square size in `style.css`, because the base CSS doesn't set one.

## Sign in

The app's root page offers sign in or guest play. It calls `initAuth()` on load and sends the browser to the player's account provider and back. After sign in, it opens My games (`knightsky/my-games.html`). The Profile page (`knightsky/profile.html`) shows the account and has the **Sign out** button. On both pages, the profile logo at the top right shows the player's Bluesky picture, or the first letter of their handle if they have none (`ali.bsky.social` shows "A"). It shows "?" until the profile loads, or if the lookup fails. **Note:** Bluesky can give an account a default profile picture (such as an "@" symbol), and the logo shows it like any other picture. Once the player removes it on Bluesky, the logo shows the letter. Guest play opens the Play page against the computer (`play.html?mode=bot`). The demo has no sign-in form: it restores the same session with `initAuth()` and uses it only for online games. The reasoning is in [ADR 0007](../adr/0007-atproto-oauth-sign-in.md). Attempting to sign out deletes the session, whether the revoke request succeeds or fails. Once the session is deleted, the user is signed out on any open tab.

## Online games

When a session is restored, `main.js` loads `src/app/online/onlineGames.js` (with the Jetstream listener) and lists the player's ongoing games under **Your online games**. Each item shows the opponent's handle and `waiting for them to accept`, `your move`, `their move`, `sending your move` or `game over`. A game with an opponent move the player has not opened is marked `(new move)`.

Choosing a game puts it on the board with the player's side at the bottom. The board only takes a move on the player's turn, after the invitation is accepted. A move shows at once and is written to the player's game record; if the write fails it is taken back and the status line says why. Choosing a mode button, Start New Game or a colour leaves the online game for a local one. Start New Game is disabled for online games. Resign ends the game as a loss for you; it is available on your turn or theirs. In a timed game the clocks show the time from both game records and tick on the side to move; untimed games hide them. When a side runs out of time the board takes no more moves and the status line says so; the game is ended on time in #178.

Every opponent update goes through `respondToOpponent()`. A bad update gets a reject record and the board keeps the agreed position. A record still one move behind the player's, as when the opponent hasn't answered yet, is not rejected. When the opponent rejects the player's move, the board goes back so the player can move again. Moves in other games are announced in the `role="status"` line below the list. If the session is deleted (signing out on the Profile page in another tab), the demo stops the watcher and returns to a local game.

| Situation | Status line |
| :--- | :--- |
| Waiting for acceptance | `Waiting for @bob to accept.` |
| Player's turn / opponent's turn | `Your move.` / `Waiting for @bob to move.` |
| Opponent rejected the player's move | `@bob rejected your move: the move is illegal. Your move.` |
| Player rejected the opponent's update | `... You rejected @bob's last update: the move history does not match.` |
| Write failed | `Your move was not sent: <reason>. Your move.` |
| Draw offered | `... @bob offers a draw; moving declines it.` |
| A clock ran out | `You ran out of time. ...` / `@bob ran out of time. ...` |
| Ended | `You win by resignation.`, `Draw by agreement.`, `You lose by checkmate.` |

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

The reasoning is in [ADR 0004](../adr/0004-chessground-demo-testing.md).

**Unit tests** (`npm test`)

- **Clock:** starts full and not running, charges time to the right side, switches sides, stops, resets, flags at zero, and never goes below zero.
- **Auth:** `getProfile` returns the profile, throws on an HTTP error, and passes on a network failure (`src/atproto/testing/auth.test.js`, with `fetch` mocked).
- **Shared board features** (`src/app/board/testing/`): material summary (level, ahead, most valuable first, after a promotion), promotion picker layout for both colors and orientations plus arrow keys, and coordinate labels for both orientations.
- **Screen readers and keyboard** (`src/app/board/testing/`, #196): the announcer's messages (why a piece can't move, the hint in words, the armed Resign, the flip, the captured pieces with the lead), a repeated message read again, the material in words beside the hidden glyphs, Tab wrapping inside the game-over panel, and shortcuts ignoring Alt and key repeats.
- **Bot strength** (`botStrength.test.js`): presets, Elo levels and labels, clamping and remembering the Elo.
- **Adapter:** undo to an exact earlier position, refusing to undo too far, reopening a finished game. 20 legal moves at the start, a legal move updates the FEN, an illegal move is rejected and changes nothing, a promotion with no letter gives a queen, promotion squares appear only once in `legalMoves()`, `isPromotion` tells a promotion from a normal move, promotion to a rook, bishop or knight (White, Black, and with a capture), and every ending in the status table except time.

**Browser checklist** (`npm run dev`). Each line starts from a new game. This checklist is for the demo page, which is now a test page ([ADR 0017](../adr/0017-play-screen-replaces-the-demo-page.md)); the Play screen's checklist is in the [Play screen spec](play-screen.md).

- [ ] The board shows the starting position with White at the bottom. Both clocks show 10:00 and aren't running.
- [ ] Clicking a piece highlights its legal squares. Clicking or dragging to one of them plays the move.
- [ ] A piece dropped on an illegal square goes back. Neither side can move out of turn.
- [ ] `1. e4` starts Black's clock, and White's stays at 10:00.
- [ ] Castling, `1. e4 e5 2. Nf3 Nf6 3. Bc4 Bc5 4. O-O`: the rook moves too.
- [ ] En passant, `1. e4 a6 2. e5 d5 3. exd6`: the captured pawn disappears.
- [ ] Promotion, `1. a4 b5 2. axb5 a6 3. bxa6 h6 4. a7 h5 5. axb8`: a column of pieces drops from b8. Choosing the knight puts a white knight on b8.
- [ ] Promotion cancelled: same moves, then press ✕, Esc or click elsewhere on the board. The pawn goes back to a7, the black knight is back on b8, and it is still White's move.
- [ ] Promotion by keyboard only: the queen has focus, the arrow keys move along the column, and Enter chooses.
- [ ] Timeout during promotion: pick 1+0, reach the promotion, and leave the picker open. The picker closes, the pawn goes back, and the board freezes.
- [ ] Material: after `1. e4 d5 2. exd5`, White shows ♟ +1. After `1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4`, White shows ♟ and Black shows ♙ (level, no +N).
- [ ] Coordinates: rank numbers sit top-left in the left column and file letters bottom-right in the bottom row, and they flip when playing Black.
- [ ] Opening: after `1. e4 e5 2. Nf3 Nc6 3. Bc4` the page shows `C50 · Italian Game`.
- [ ] Undo against the bot: play two moves, press Undo, and both your move and the bot's reply are gone, both clocks show their times from before your move, and your clock runs.
- [ ] Premove against the bot: play `1. e4`, then queue `d2d4` while the bot thinks. It plays right after the bot's reply.
- [ ] Can't-move feedback: after `1. e4 e5 2. Qh5 Nc6 3. Qxf7+`, picking up the a7 pawn blinks Black's king red.
- [ ] Sounds: moves, captures and check each make a sound; Sound off silences them.
- [ ] Game over: after Fool's Mate the panel says `Black wins / by checkmate`; Copy PGN gives the Seven Tag Roster (Event, Site `KnightSky`, Date, Round `-`, White, Black, Result), then `1. f3 e5 2. g4 Qh4# 0-1`; Rematch starts a new game.
- [ ] Flip: F turns the board, swaps the Black and White rows, and keeps the selection.
- [ ] Hint against the bot: Hint shows a blue arrow, which goes away after my move.
- [ ] Time control: with 3+2, each move adds 2 seconds to the side that moved; No clock hides the clocks.
- [ ] Resign: one click shows `Confirm resign?`; a second click within 3 seconds resigns.
- [ ] Bot Elo: choose Bot Elo, move the slider to 2400, and the page shows `vs Stockfish ≈2400`. After a reload the slider is still at 2400.
- [ ] Check, `1. e4 e5 2. Qh5 Nc6 3. Qxf7+`: the king is highlighted and the status says `Black to move, in check`.
- [ ] Checkmate, `1. f3 e5 2. g4 Qh4#`: the status says `Checkmate. Black wins.` The board and clocks freeze.
- [ ] Threefold repetition, `1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8`: the status says `Draw by threefold repetition.`
- [ ] Timeout: pick 1+0, play one move for White, and wait. The status says `White wins on time.`
- [ ] Background tab: play one move, switch tabs for 30 seconds, and come back. About 30 seconds should be gone.
- [ ] New Game resets the board, clocks, and status line, even after a game has ended.
- [ ] Resign in Player vs Player: after `1. e4`, Resign says `White wins by resignation.` The board and clocks freeze.
- [ ] Bot Easy, Play White: after each of your moves, the bot answers and its clock runs while it thinks.
- [ ] Bot Easy, Play Black: the board turns with Black at the bottom and the bot plays White's first move. You can't move White's pieces.
- [ ] Bot Max: start a game, then press Start New Game while the bot is thinking. The new board stays at the starting position.
- [ ] Resign against the bot while it's thinking: the bot's side wins and the bot's answer doesn't appear on the board.
- [ ] Screen reader (VoiceOver, #196): after `1. e4 e5 2. Qh5 Nc6 3. Qxf7+`, picking up the a7 pawn reads `Can't move: your king is in check`. After `1. e4 e5 2. d3 Bb4+ 3. Nc3 Nf6`, picking up the c3 knight reads `Can't move: that piece is pinned`.
- [ ] Screen reader: Hint against the bot reads e.g. `Hint: knight to f3`, with no new text on the page, only the arrow.
- [ ] Screen reader: one click on Resign reads `Confirm resign? Press again to resign.`
- [ ] Screen reader: F reads `Board flipped, Black at the bottom`, and again `Board flipped, White at the bottom`.
- [ ] Screen reader: after `1. e4 d5 2. exd5`, White's row reads `Captured: pawn. Up 1.`, not the glyphs.
- [ ] Sound button: its label stays `Sound`; VoiceOver reads it as a toggle button, pressed or not, and it's struck through when off.
- [ ] Game-over panel: it opens over a dimmed page with focus on Rematch. Tab and Shift+Tab stay on its three buttons, the page behind can't be clicked, and Escape or Close puts focus back where it was (e.g. Resign). Pressing F while it's open flips the board and keeps the panel.
- [ ] Time control: the dropdown has its own `Time control` label, outside the `Your colour` group.
- [ ] F shortcut: holding F flips once; Alt+F, Ctrl+F and Cmd+F don't flip. VoiceOver reads the Flip button's shortcut as F.
- [ ] Sign in on the root page, then open the demo: **Your online games** appears without signing in again.
- [ ] Open the demo without signing in: there is no online section, and **Back to sign in** returns to the root page.
- [ ] Online (needs a game made with `createInvite`/`acceptInvite`; there is no invite button yet, #66): **Your online games** lists the ongoing games with the opponent's handle.
- [ ] Online: after a reload while waiting for the opponent, the game still shows `their move` and no reject is sent.
- [ ] Online: a move appears at once, the game shows `their move`, and the opponent's browser shows it within a few seconds.
- [ ] Online: an opponent move in a game that isn't open marks it `(new move)` and is announced.
- [ ] Online: the opponent's draw offer shows `offers a draw; moving declines it.`, and the notice goes away after the player moves.
- [ ] Online: signing out on the Profile page in another tab hides the list here and returns to Player vs Player.
- [ ] Online: Resign ends the game with `You lose by resignation.`; the opponent sees `You win by resignation.`

## Before deploying or comparing

- **Deploying:** the deploy job from [ADR 0006](../adr/0006-deploy-to-github-pages.md) now builds this demo. chessground and Stockfish are GPL-3.0 and this repo is ISC, so licensing still needs to be settled in #13.
- **Comparing:** this demo includes our engine, the bot, and a clock, so #13 needs to compare like with like.
