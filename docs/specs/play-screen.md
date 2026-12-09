# Play Screen Spec

- **Issue:** #210 (the look and feel came in #223)
- **Status:** Draft
- **Date:** 2026-12-07
- **Related:** #188 (the first Play screen), the Chessground demo spec (#12, #95; removed with the demo page, see [ADR 0020](../adr/0020-remove-the-demo-page.md)), #139 (premoves), #116 (draws online), #179 (QoL in online games), [ADR 0017](../adr/0017-play-screen-replaces-the-demo-page.md) (the demo page)

## What we're building

`play.html` is where people play: against the computer (`play.html?mode=bot`) or an online game
of the signed-in player (`play.html`, or `play.html?game=<id>` for one game). It replaces the
Chessground demo page as the place to play. The demo stays as a test page, and its features
come over by reusing its modules, not by copying them.

| Against the computer | Online |
| :--- | :--- |
| Difficulty: Easy, Medium, Hard, Max, or Custom Elo (about 1320 to 3190) | The list of my online games; choosing one shows it. An invite not accepted yet shows a **Copy invite link** button, so its link can be shared again (#224), and my own also shows **Cancel invite**, two clicks (#225) |
| Time control: 1+0 up to 15+10, or No clock | The game's time control from its records, with both clocks ticking (#65); untimed games show "Correspondence · no time limit". Invites use the same seven choices as the bot page (#181) |
| Play White or Black | My colour comes from the game |
| Undo (my move and the reply, with both clocks), Hint | Not online by design: records only grow, and a hint would be cheating |
| Premoves, several in a row (#139) | Premoves, several in a row, on the opponent's turn (#139) |
| Resign (two clicks), New game (two clicks during a game) | Offer and accept a draw (#116); Resign, two clicks (#117) |
| Game-over panel with Rematch and Copy PGN | Game-over panel with Rematch (same opponent, colours swapped, same clock) and Copy PGN (#179) |

On both: the demo's board with readable coordinates, legal moves, the promotion picker, the
can't-move feedback (king blink and tone), flip board (F), captured pieces and +N, move sounds,
and the move list.

## What the page looks like

```
┌──────────────────────┐  ┌────────────────────────────────┐
│                      │  │ Computer   Hard · Black  3:00  │  <- opponent card, captured pieces
│                      │  ├────────────────────────────────┤
│        board         │  │ Moves    Computer · 3+2 Blitz  │
│                      │  │ Opening · French: Knight Var.  │  <- opening name, once there is one
│                      │  │ 1. e4   e6                     │
│                      │  │ 2. Nf3  d5                     │
└──────────────────────┘  ├────────────────────────────────┤
 Your move                │ You        White         2:58  │  <- my card, captured pieces, +N
                          └────────────────────────────────┘
                          [ Flip board ] [ Undo ] [ Hint ]
                          [ Resign ] [ New game ]
```
Before a game against the computer, the panel shows **Play the computer** (Difficulty, the Elo
slider for Custom Elo, Time control, Your color, Start game). Online, the panel shows **Your
online games** above the cards, and the buttons are Flip board, Offer draw and Resign.

## Who does what

| File | Job |
| :--- | :--- |
| `src/app/knightsky/play.js` | Starts the page in bot or online mode, draws the board and the panel, handles the buttons |
| `src/app/knightsky/botGame.js` | The game against the computer: moves, clock, undo, hint, Elo and time control |
| `src/app/knightsky/onlinePage.js` | Online mode: the game list (with Copy invite link and Cancel invite for open invites), the selected game, moves, premoves and draws through the online games store |
| `src/app/knightsky/board.js` | The Chessground board with the Play screen's settings |
| `src/app/board/` | Shared with the demo: premove queue, promotion picker, material, coordinates, sounds, announcer, game-over panel, confirm button, king alert, shortcuts |
| `src/app/game/` | The game adapter, clock, time controls, bot strength, hint, low-time warning, end-of-game text |

## Premoves

My pieces stay movable on the opponent's turn; each move made then is queued (up to 10) and
shown on the board at once with a grey arrow. When it is my turn the first queued move is
played; if it is no longer legal, it and the rest are dropped. A king premove onto the g/c file
or onto its own rook castles. Right-click, Escape, Undo, the end of the game or a new game clears
the queue. The queue lives in `src/app/board/premoves.js` and is used in both modes.

## Testing

- Unit tests for every module above, including a check of every move of 80 random games against
  the engine for the premove queue.
- Each PR of the #210 stack (#215, #216, #218, #220) lists the steps used to hand-test it in
  `npm run dev`, and what happened.
- The browser checklist below, moved here from the Chessground demo spec
  and changed for the Play screen (#210). It has no Player vs Player items, as the Play screen
  plays the computer or an online game. The decisions about the demo page are in
  [ADR 0017](../adr/0017-play-screen-replaces-the-demo-page.md) and
  [ADR 0020](../adr/0020-remove-the-demo-page.md).

**Browser checklist** (`npm run dev`, `/play.html?mode=bot` unless an item says otherwise). Each
line starts from a new game, at Easy and 10+0 unless it says otherwise.

- [ ] Before Start game, the panel shows Play the computer (Difficulty, Time control, Your color).
      After Start game the board shows the starting position with White at the bottom and both
      clocks show 10:00.
- [ ] Clicking a piece highlights its legal squares. Clicking or dragging to one of them plays the
      move; a piece dropped on an illegal square goes back.
- [ ] `1. e4` starts the computer's clock, and mine stays at 10:00 until my next turn.
- [ ] Castling, `1. e4 … 2. Nf3 … 3. Bc4 … 4. O-O`: the rook moves too.
- [ ] En passant: when the computer pushes a pawn two squares next to mine (or mine is captured
      that way), taking en passant removes the passed pawn too. As the computer picks its own
      moves, this only comes up in some games; the premove engine check covers it every time.
- [ ] Promotion: a column of pieces drops from the promotion square. Choosing the knight puts a
      knight there; ✕, Esc or a click elsewhere puts the pawn back and it is still my move.
- [ ] Promotion by keyboard only: the queen has focus, the arrow keys move along the column, and
      Enter chooses.
- [ ] Material: after I capture a pawn, my card shows ♟ +1; after an even trade both cards show the
      captured pieces, with no +N.
- [ ] Coordinates: rank numbers top-left in the left column and file letters bottom-right in the
      bottom row, flipping with the board.
- [ ] Opening: after `1. e4 e5 2. Nf3 Nc6 3. Bc4` the top of the moves card shows
      `C50 · Italian Game` (or the opening the computer's replies lead to).
- [ ] Undo: after two moves, Undo takes back my move and the reply, both clocks go back, and Undo
      is greyed out at the start.
- [ ] Premoves: play `1. e4`, then queue Nf3, Bc4 and castling (king onto h1) while the computer
      thinks. Each shows at once with a grey arrow and they play one per reply, as `2. Nf3`,
      `3. Bc4`, `4. O-O`, with no piece sliding back. Right-click or Escape clears the queue.
- [ ] Can't-move feedback: when I'm in check, picking up a piece that can't answer it blinks my
      king red and plays a low tone.
- [ ] Sounds: moves, captures and check each make a sound.
- [ ] Hint: Hint shows "Thinking…", then a blue arrow, and the button counts `Hint (1 used)`. The
      arrow goes away after my move.
- [ ] Time control: with 3+2 both clocks start at 3:00 and my move adds 2 seconds; with 1+0 my
      clock beeps once under 0:10, never the computer's.
- [ ] Custom Elo: the slider shows only for Custom Elo, and at 2400 the computer's card shows
      `Stockfish ≈2400`. After a reload the time control and Elo are remembered.
- [ ] Flip: F or Flip board turns the board so the other colour is at the bottom, and the
      coordinates flip with it (rank numbers in the left column, file letters in the bottom row);
      holding F flips once.
- [ ] Resign: one click shows a red `Confirm resign?`; a second click within 3 seconds resigns and
      the game-over panel says who won `by resignation`.
- [ ] Game over: the panel opens with focus on Rematch, Tab stays on its three buttons, and Escape
      or Close puts focus back. Copy PGN starts with the Seven Tag Roster; Rematch starts a new
      game with the colours swapped.
- [ ] New game during a game: the first click shows `End game?`, the second goes straight to the
      settings with no game-over panel; after a game has ended one click is enough.
- [ ] Play Black: the board turns with Black at the bottom and the computer plays White's first
      move.
- [ ] Checkmate: when a game ends in checkmate (e.g. losing to Max), the status says who won by
      checkmate, the board and clocks freeze, and the game-over panel opens.
- [ ] Threefold repetition: if the same position comes up three times (e.g. both sides moving a
      knight out and back), the status says it is a draw by threefold repetition. It depends on the
      computer's replies, so it may need a few tries.
- [ ] Timeout: pick 1+0, play one move, and wait. The computer wins on time and the board freezes.
- [ ] Background tab: play one move, switch tabs for 30 seconds, and come back. About 30 seconds
      are gone from my clock.
- [ ] Resign while the computer is thinking (Max): the computer wins, and its reply doesn't appear
      on the board.
- [ ] Max: start a game, then New game twice while the computer thinks. The new game starts from
      the starting position.
- [ ] Look: Inter is the page font, the board is lavender, and the game-over panel and armed
      buttons use the dark theme (armed Resign red, armed New game purple).
- [ ] Screen reader (VoiceOver): picking up a pinned or blocked piece reads why it can't move,
      Hint reads e.g. `Hint: knight to f3`, one click on Resign reads the confirmation, and F reads
      `Board flipped, Black at the bottom`.
- [ ] Online (`/play.html`, signed in): **Your online games** lists my games with the opponent's
      handle and whose move it is; choosing one shows it.
- [ ] Invites: choose 3+2 in Challenge a player; the recipient sees 3 minutes + 2 seconds
      per move before accepting. Both clocks start at 3:00 and add 2 seconds after each
      player's move. No clock and old records without a clock remain untimed (#181).
- [ ] Online: a move appears at once and in the opponent's browser within a few seconds.
- [ ] Online: on the opponent's turn I can queue premoves, which play after their move (needs two
      accounts).
- [ ] Online: Offer draw shows `Draw offered`; the opponent sees `Accept draw` and the offer
      message, and accepting ends the game as a draw on both screens (needs two accounts).
- [ ] Online: Resign needs two clicks and ends the game for both players.
- [ ] Online: Cancel invite on an invite nobody accepted needs two clicks. The invite leaves the list
      without a reload, in other open tabs too, and its link shows `This invitation no longer
      exists.` After the opponent accepts an invite, its Cancel invite is gone (needs two accounts).
- [ ] Online: the opponent's moves make the move, capture and check sounds; opening or switching
      games makes none.
- [ ] Online: when the game on screen ends, the game-over panel opens once in both browsers with the
      result and Copy PGN. Rematch sends a new invite to the same opponent with the colours swapped
      and opens it (needs two accounts).
- [ ] Online: there is no Undo, Hint, Custom Elo or New game.
- [ ] Two players (#260): on My games, Two players on this device opens the setup with it already
      chosen (or choose Opponent → Two players on this device). Difficulty and colour are
      hidden; White and Black move in turn on one board, Undo takes back one move, there is no
      Hint, and the cards say Player 1 (White) and Player 2 (Black).
- [ ] Sound (#260): the Sound button turns move sounds off (struck through) and on again, in both
      modes, and stays as set after a reload in the same tab.
- [ ] Promotion online (#260): promoting in an online game uses the board's picker, as against the
      computer.
- [ ] Game-over panel (#260): after Resign, closing the panel puts focus on New game, not on the
      disabled Resign.
- [ ] Type a move (#80): under the board, typing `e4`, `Nf3`, `O-O` or `e2e4` and pressing Enter
      plays it, against the computer, with two players and online; an illegal move says so, and typing an F in the
      box doesn't flip the board.

## What is left

Nothing for now: the online QoL features (#179) and time control in invites (#181) are done.
