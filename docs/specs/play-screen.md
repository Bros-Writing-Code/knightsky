# Play Screen Spec

- **Issue:** #210 (part of it; the look and feel is Congke's part)
- **Status:** Draft
- **Date:** 2026-12-07
- **Related:** #188 (the first Play screen), the [Chessground demo spec](chessground-demo.md) (#12, #95), #139 (premoves), #116 (draws online), #179 (QoL in online games)

## What we're building

`play.html` is where people play: against the computer (`play.html?mode=bot`) or an online game
of the signed-in player (`play.html`, or `play.html?game=<id>` for one game). It replaces the
Chessground demo page as the place to play. The demo stays as a test page, and its features
come over by reusing its modules, not by copying them.

| Against the computer | Online |
| :--- | :--- |
| Difficulty: Easy, Medium, Hard, Max, or Custom Elo (about 1320 to 3190) | The list of my online games; choosing one shows it |
| Time control: 1+0 up to 15+10, or No clock | The game's time control from its records, with both clocks ticking (#65); untimed games show "Correspondence · no time limit". Choosing it in the invite is #181 |
| Play White or Black | My colour comes from the game |
| Undo (my move and the reply, with both clocks), Hint | Not online by design: records only grow, and a hint would be cheating |
| Premoves, several in a row (#139) | Premoves, several in a row, on the opponent's turn (#139) |
| Resign (two clicks), New game (two clicks during a game) | Offer and accept a draw (#116); Resign online is #117 |
| Game-over panel with Rematch and Copy PGN | Game-over panel online: #179 |

On both: the demo's board with readable coordinates, legal moves, the promotion picker, the
can't-move feedback (king blink and tone), flip board (F), captured pieces and +N, move sounds,
and the move list.

## What the page looks like

```
┌──────────────────────┐  ┌────────────────────────────────┐
│                      │  │ Computer   Hard · Black  3:00  │  <- opponent card, captured pieces
│                      │  ├────────────────────────────────┤
│        board         │  │ Moves    Computer · 3+2 Blitz  │
│                      │  │ C00 · French: Knight Variation │  <- opening name, once there is one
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
| `src/app/knightsky/onlinePage.js` | Online mode: the game list, the selected game, moves, premoves and draws through the online games store |
| `src/app/knightsky/board.js` | The Chessground board with the Play screen's settings |
| `src/app/board/` | Shared with the demo: premove queue, promotion picker, material, coordinates, sounds, announcer, game-over panel, confirm button, king alert, shortcuts |
| `src/app/chessground-demo/` | Reused from the demo: the game adapter, clock, time controls, bot strength, hint, low-time warning, end-of-game text |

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
- Online premoves and draws still need a test with two accounts.

## What is left

- The look and feel of the Play screen (#210, Congke).
- QoL in online games: game-over panel, Rematch, sounds for the opponent's moves (#179).
- Ending an online game on time (#178), time control in invites (#181), Resign online (#117). Once a clock runs out the board takes no more moves (#65), but the game isn't ended yet.
