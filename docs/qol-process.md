# Quality-of-life features: from playtesting to tested code

This note explains where the 15 quality-of-life (QoL) features in #95 came from, how each one
became an issue and a pull request, and how they were checked. It is meant for teammates who
want to know why a feature exists, and for anyone adding a similar feature later.

## Where the ideas came from

Once the board, the engine and the Stockfish bot worked end to end, I played many games against
the bot and in Player vs Player mode, at different strengths and as both colours. I compared
each game with how the same moment feels on lichess and chess.com, and wrote down every moment
that felt broken, confusing or missing. The board was correct, but it was hard to play on:

- A misclick against the bot ruined the game, with no way back.
- Waiting for the bot's reply left nothing to do; on other sites you can premove.
- A pawn on the last rank always became a queen.
- The bot had one strength, too strong for most players.
- Picking up a pinned piece, or any piece while in check, did nothing at all. The board looked
  frozen rather than telling you why.
- The game ended silently, with only a line of text, and the board made no sound.
- There was no way to see the material balance, the opening, or the board from the other side.
- One click on Resign ended the game.

Each of these became one user story and one sub-issue of #95. Features that also need online
games (premoves, time control in invites, timeouts) were split so the bot and local part could
land first; the online parts are tracked in #179, #181 and #178, so no issue closes half done.

## User stories

| User story | Issue | PR | How it was checked |
|---|---|---|---|
| As a player, I want to see who is ahead in material, so I can judge the position at a glance. | #137 | #156 | Unit tests for the material count; hand-tested captures and promotions |
| As a player, I want to take back a move against the bot, so one misclick doesn't ruin a practice game. | #138 | #157, #180 | Unit tests for undo; integration tests (undo, and the clock after undo); found by playtesting that the clocks kept running, fixed in #180 |
| As a player, I want to premove while the bot thinks, so fast games flow like on other sites. | #139 | #159 | Hand-tested legal, illegal and cancelled premoves |
| As a player in a fast game, I want to queue several premoves in a row, so I can play out a sequence I've already worked out without waiting for each reply. | #139 | Premove PR in the #210 stack | Found by playtesting the Play screen against Bot Max: only one premove can wait at a time, like lichess, while chess.com allows several. 19 unit tests for the queue (order, castling, en passant, promotion, illegal moves, arrows, the cap of 10), a check of every move of 80 random games against the engine (about 12,000 premoves) and 5 tests for online premoves; hand-tested against Bot Max with the checklist below; playtesting the queue found three bugs, listed below |
| As a player, I want to choose what my pawn promotes to, so I can underpromote when it matters. | #140 | #160 | Unit tests for the picker layout and keyboard focus; hand-tested both colours and a flipped board |
| As a player, I want to pick the bot's strength, so I get a game at my level. | #141 | #161 | Unit tests for the Elo options (Stockfish's range is 1320 to 3190) |
| As a player, I want board coordinates, so I can read and talk about moves. | #146 | #162 | Unit tests for the labels in both orientations |
| As a player, I want to see the opening's name, so I learn what I am playing. | #147 | #163 | Unit tests against the CC0 lichess opening list |
| As a player, I want to see why a piece can't move, so a pin or check doesn't look like a frozen board. | #148 | #164, #165 | Unit tests for the reason; the king blinks and a falling "refused" tone plays (the tone was added after playtesting showed the blink alone was easy to miss) |
| As a player, I want sounds for moves, captures, check and the end, so I notice the bot's reply without staring at the board. | #149 | #165 | Unit tests for which sound each move makes; mute switch hand-tested |
| As a player, I want a clear game-over panel, so I know how the game ended and can start the next one. | #150 | #166 | Unit tests for the result text; integration tests for mate and repetition |
| As a player, I want to flip the board, so I can see the game from my opponent's side. | #151 | #167, #180 | Hand-tested; found by playtesting that a selected piece was dropped on flip, fixed in #180 |
| As a player, I want a hint, so I can learn when I am stuck. | #152 | #168 | Unit tests; found by playtesting that the hint arrow stayed on the board after starting as Black, fixed by clearing it before the board turns |
| As a player, I want to choose a time control, so I can play a quick or a slow game. | #153 | #169 | Unit tests for the clock with increments |
| As a player, I want Resign to ask once more, so a misclick doesn't end my game. | #154 | #170 | Unit tests for the confirm button |
| As a player, I want to see the captured pieces, not just a number, so the balance is clear even when material is level. | #155 | #171 | Unit tests; found by playtesting that the material bar was empty when material was level |

## From issue to code

- **Shared modules.** Each feature that a board needs lives in `src/app/board/` (material,
  promotion picker, coordinates, king alert, sounds, game-over panel, confirm button, and after
  the clean-up below: the screen-reader announcer, keyboard shortcuts, board geometry, session
  settings and UCI parsing). Any board page can use them, so the bot page and the Play screen
  don't each grow their own copy.
- **Small stacked PRs.** Each feature is one PR on top of the one before (#156 to #171), so each
  review covers one idea. Fixes found in review or testing are new commits on top, never
  rewrites, so reviewers can see what changed.
- **Keeping up with `main`.** When the online games store (#174) changed the same page, `main`
  was merged up the whole stack and the QoL code was moved onto its `showGame()` and
  `lastMove()` instead of keeping two versions.

## How it was tested

1. **Unit tests** for every module in `src/app/board/` and every new helper.
2. **Integration tests** (#172, PR #173): seven whole games through the bot page's game logic,
   such as Fool's Mate, an Italian Game with trades, undo then a different move, a promotion
   with a capture, check with stuck pieces, a 3+2 clock with undo, and threefold repetition.
3. **Hand testing** in `npm run dev` after every change, with this checklist:
   - Bot mode: premove, promotion (both colours, flipped board), Elo and time control, undo
     (board and both clocks), hint, flip, coordinates, opening name, captured pieces, the
     can't-move blink and tone, sounds and mute, confirm resign, the game-over panel.
   - Player vs Player mode: moves work, and bot-only tools (premove, undo, hint) are off.
   - Play screen premoves (#139), against Bot Max so it is always thinking. What to expect:
     - Queue `Nf3`, `Bc4` and castling while the bot thinks: each piece moves at once, with a
       grey arrow per queued move.
     - After each bot reply the next queued move is played, and the queued pieces stay where
       they are (they don't slide back and replay).
     - A castling premove (king onto g1, or onto its rook) moves the rook too and is played as
       `O-O`.
     - If the bot's reply makes a queued move illegal, that move and the rest are dropped and
       their arrows go.
     - Right-click or Escape clears the queue; so do ending the game and starting a new one.
       A hint arrow is not removed by the queue.
     - A queued pawn capture onto the last rank becomes a queen, and a queued en passant
       removes the taken pawn at once.
     - Online, the same queue works on the opponent's turn (to check with two accounts).
4. **Acceptance check**: before closing an issue, each acceptance criterion was checked
   against the running app. Two gaps found this way (clocks on undo, selection on flip) were
   fixed in #180 before their issues could close.

### Bugs playtesting caught

| Bug | Fix |
|---|---|
| The hint arrow stayed after starting a game as Black | Clear the arrow before the board turns (#168) |
| The material bar was empty when material was level | Show the captured pieces themselves (#155) |
| Undo kept the time already used and the clock kept running | Undo restores both clocks (#180) |
| Flipping the board dropped the selected piece | Re-select it after the flip (#180) |
| The can't-move blink was easy to miss | A distinct falling tone (#149) |
| Queued premoves slid back and replayed after every opponent move | Draw the real position with the queued moves made on it (#139) |
| A castling premove left the king beside its rook | A king premove onto the g/c file or its own rook castles, moving the rook too (#139) |
| Premove arrows stayed after the queue emptied or a new game started | Remove them then, leaving other arrows such as a hint alone (#139) |
| A queued en passant left the taken pawn on the board for a moment (found by the random-games test) | Remove the taken pawn with the move (#139) |

### Bugs the review pass caught

After the stack was reviewed as a whole, a second pass over the merged code found 15 more
problems (#192, PR #200), such as White's first move not earning the clock increment, the
low-time beep sounding for the bot's clock, a hint being dropped by a redraw of the same
position, and `whyNoMoves` calling a king pinned. They were fixed in one PR with a commit per
area, each with a test that fails without its fix, and the page-only fixes were checked by hand.
That hand check caught one fix that did not work at first (flipping with a stuck piece still
blinked the king, because Chessground reports the re-selection 1 ms later), which was fixed and
checked again. Code review on #200 then caught two more: on phones the first tap could leave
audio locked (now unlocked on `pointerup`, `touchend` or a key until it runs), and in online games
my own move didn't cancel a half-armed Resign.

### Clean-up after the review

The same review opened six follow-up issues, done as one more stack of small PRs, each
hand-tested with the steps written in its description:

| Issue | PR | What changed |
|---|---|---|
| #197 | #202 | Removed dead code (unused exports and options); the armed Resign button turns red |
| #193 | #204 | Games loaded from PGN (every online game) keep their full history, so captured pieces work online; Copy PGN starts with the Seven Tag Roster |
| #194 | #205 | `main.js` split into small tested modules (clock times in the game, one end-of-game description, low-time warnings, shared helpers); no behaviour change |
| #195 | #206 | The app uses the engine's public API instead of its own copies (sounds from SAN, one UCI parser, shared colour helpers) |
| #196 | #207 | Screen-reader and keyboard pass: a shared live region reads out the king alert, hint, armed Resign, flip and captured pieces; the game-over panel is a native modal `<dialog>`; checked with VoiceOver |
| #198 | #201 | Docs caught up: engine README, ADR 0013, the demo spec and the stacked-PR version rule |

The automated suite grew to 747 tests across 50 files.

### The Play screen (#210)

The QoL features were then brought into the new Play screen (#188) as one more stack of small
PRs, merged in order: the demo's board with readable coordinates (#215), the QoL features against
the computer (#216), multiple premoves against the computer and online (#218, #139), and undo,
hint, time control, Custom Elo, the opening name and a two-click New game (#220). Congke's styling
(#223) and the Play screen spec (#222) finish #210.

Code review of the stack by Congke caught six more bugs, each fixed with a test that fails
without its fix (the New game one was also checked by hand):

| Bug | Fix |
|---|---|
| Confirming New game during a game opened the game-over panel over the settings | New game counts the game's end as already shown and goes straight to the settings (#216) |
| An online premove was sent to whichever game was shown when its timer fired | Sent only if the same game is still shown in the same position (#218) |
| Sending the first premove dropped the rest of the queue even when the write worked | The queue waits while a move is sent, and is dropped only if the write fails (#218) |
| After the opponent rejected my move, a queued premove could be sent in its place | A rejection drops the queue, like a failed write (#218) |
| A second redraw before a premove was sent took the next one too and dropped it | The premove already taken stays pending until it is sent (#218) |
| A hint could still appear after the game ended on time | A hint is returned only while the game is going on (#220) |

## What is left

- Online premoves (#218): the unit tests cover them, but a check in a real online game with two
  accounts is still to do (online draws, #214, were checked this way by James).
- #179: the same features in online games; Resign online is #117.
- #178 and #181: timeouts and time control in invites, after the online clock (#64) and
  invites (#68).
- Invites: copying an open invite's link again (#224) and cancelling an invite that hasn't been
  accepted (#225, backlog).
