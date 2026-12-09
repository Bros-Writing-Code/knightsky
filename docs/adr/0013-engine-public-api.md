# ADR 0013: Engine design decisions and public API contract

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** Engine team (Russel, Congke, Keanu)
- **Related:** [Issue #26](https://github.com/Bros-Writing-Code/knightsky/issues/26), [ADR 0001](0001-move-record-format.md) (record format), [ADR 0002](0002-0x88-board-representation.md) (board), [ADR 0003](0003-functional-move-generation.md) (functional design), [ADR 0005](0005-game-state-operations.md) (`applyMove`), [ADR 0009](0009-jsdoc-typechecking-and-code-reports.md) (type checking), [engine README](../../src/engine/README.md)

## Summary

- The engine is a set of **pure functions** with no runtime dependencies. Nothing modifies a game state.
- **Untrusted input returns a `Result`**; only bugs in our own code throw.
- **PGN is the source of truth** for the board: FEN and checkmate or draw-rule endings are checked against it. Draw agreements, resignations and clocks also need the players' records and timing information.
- **Draws are automatic**: no claim step, which keeps online play simple.
- Every speed-up was **measured** before it was kept, and correctness is checked against chess.js, perft counts and Stockfish.
- **Stockfish stays outside the engine**, behind an adapter.

## Terminology

| Term          | Meaning                                                                                                          |
| :------------ | :--------------------------------------------------------------------------------------------------------------- |
| `GameState`   | The engine's snapshot of a game: board, side to move, castling rights, clocks, move and position history, status. |
| `Result`      | `{ ok: true, value }` on success or `{ ok: false, error }` on failure, returned instead of throwing.             |
| UCI           | Move notation by squares, e.g. `e2e4`, `e7e8q`.                                                                  |
| SAN           | Human move notation, e.g. `Nf3`, `exd5`, `O-O`, `e8=Q+`.                                                         |
| FEN           | One line of text describing a position.                                                                          |
| PGN           | A whole game as SAN moves, e.g. `1. e4 e5 2. Nf3`.                                                               |
| Perft         | Counting every legal move sequence to a fixed depth; the counts for standard positions are known exactly.        |

## Context

Two teams build on the engine. The UI draws the board and runs the bot, and the AT team checks every move an opponent writes to their repo. An opponent's record is untrusted input: anyone can write anything to their own repo.

ADRs 0002, 0003 and 0005 settled the board, the functional style and `applyMove`. Since then the engine has gained PGN support, opponent-move checking, draw rules, material count, performance work and a Stockfish bot. This ADR records every engine decision made along the way, with its trade-off, so other teams know what they can rely on and new code stays consistent.

## Decision

### A. API shape

**1. Pure functions; states are never modified**

- No function changes its input or keeps hidden state. The caller owns every `GameState`.
- A new state shares unchanged parts with the old one (pieces, move history) instead of copying them. Shared pieces and move records are frozen, so one state can't change another by accident.
- _Trade-off:_ each move allocates a new state object; the cost is included in the Performance numbers below. The state object and its arrays are not frozen, so callers must not modify them (by convention, not enforced).

**2. A `Result` for untrusted input, an exception for bugs**

| Input                                                                  | Behaviour                          | Functions                                                                     |
| :--------------------------------------------------------------------- | :--------------------------------- | :---------------------------------------------------------------------------- |
| A move, SAN, PGN or record from a player or the network                | Returns a `Result`, never throws   | `applyMove`, `replayMoves`, `fromSAN`, `replayPGN`, `appendMove`, `nextMove` |
| A yes/no question                                                      | Returns `true`/`false`, `[]` or `null` | `isValidMove`, `legalMoves`, `legalMovesFrom`, `whyNoMoves`               |
| A value our own code got wrong (off-board square, malformed UCI, a move that should already be known legal) | Throws an `Error` | `getPiece`, `UCItoMove`, `toSAN` |
| A position our own code supplies                                       | Throws an `Error`                  | `createGame(fen)`                                                             |

- `nextMove` errors also carry a stable `code` (`INVALID_PREVIOUS`, `GAME_OVER`, `INVALID_PGN`, `CHANGED_MOVE`, `NO_NEW_MOVE`, `TOO_MANY_MOVES`) for the AT layer to branch on; `error` stays a readable message.
- **Never call `createGame` with an opponent's FEN.** Rebuild their game from PGN instead (see 4).
- _Trade-off:_ callers must check `result.ok` and know which functions throw (this table).

**3. One boundary: `src/engine/index.js`**

- Other teams import only from `index.js`. Everything else, including the internal fast path `nextState`, may change without notice.
- Squares cross the boundary as `{ row, col }`; the 0x88 board stays inside ([ADR 0002](0002-0x88-board-representation.md)).
- _Trade-off:_ new features need an export and README entry before others can use them; in return the core can be optimized or replaced without breaking callers.

### B. Game records and trust

**4. The engine checks moves; the AT layer checks people**

| Layer    | Checks                                                                                                    |
| :------- | :-------------------------------------------------------------------------------------------------------- |
| Engine   | `nextMove(oldPgn, newPgn)`: earlier moves unchanged, exactly one new legal move, nothing after a final result (`1-0`, `0-1`, `1/2-1/2`) |
| AT layer | The record's author DID, that the mover was the opponent (`update.value.color`), and the other fields: FEN and game endings against the replayed game, draw agreements and resignations against both records, clocks against timing information (rejects with `badFEN`, `badClock`) |

- PGN is the source of truth for the board. FEN and checkmate or draw-rule endings are checked against the replayed PGN. Other claims need more than the board: a draw agreement needs both records (the offer must have stood, see `drawState`), a resignation must come from the resigning player's own record, and clocks need the players' records and timing information. Nothing is trusted on its own ([ADR 0001](0001-move-record-format.md)).
- _Trade-off:_ every update replays the whole PGN. Games are short enough that this stays in the low milliseconds.

**5. Notation**

| Format | Used for                                                                                                       |
| :----- | :------------------------------------------------------------------------------------------------------------- |
| UCI    | Moves in and out of the API, and the bot's replies                                                             |
| FEN    | Loading a start position, display, the bot's input                                                             |
| PGN    | Game records. Mainline only: variations are rejected; tags and comments are accepted on input but dropped, and output is always canonical (`1. e4 e5 2. Nf3`) |
| SAN    | Showing moves to players                                                                                       |

- Our FEN always names the en passant square after a two-square pawn push. chess.js names it only when a capture is possible. Both are valid FEN; the repetition check (6) counts en passant only when the capture is legal.

### C. Chess rules

**6. Game end is checked after every move, and draws are automatic**

- `applyMove` stores the status, so callers never forget to check it.
- Draws need no claim: **stalemate**, **insufficient material** (K vs K, a lone bishop or knight, or bishops all on one square color), the **fifty-move rule** (100 half-moves) and **threefold repetition**.
- K+N+N vs K counts as sufficient material, matching common online play.
- _Trade-off:_ official (FIDE) rules make threefold and fifty-move draws a player's claim. Automatic draws remove a claim flow from online play, which matters for correspondence games where players aren't online together. Fivefold and 75-move rules are then never reached, so we don't check them.

**7. Material is a board count, not a capture list**

- `materialCount(state)` returns each side's pieces, `ahead` (the pieces each side has more of) and `difference` (pawn 1, knight/bishop 3, rook 5, queen 9).
- _Trade-off:_ it can't list captured pieces. "Starting set minus board" is wrong after a promotion, so we show the balance instead, as lichess does.

### D. Performance

**8. Optimize only what we measure**

Each change below was kept only after the [#50 benchmark](https://github.com/Bros-Writing-Code/knightsky/issues/50) showed a gain and all tests still passed:

| Change                                                                     | PR   |
| :------------------------------------------------------------------------- | :--- |
| Share unchanged pieces and history between states instead of copying       | #91  |
| Simulate a move for king safety only when it could matter (king move, pin, check, en passant) | #100 |
| Build the repetition key directly instead of through a full FEN            | #101 |
| Skip the second legality check when replaying PGN                          | #121 |

- Refactors are benchmarked too, e.g. splitting the FEN functions for readability (#131) showed no slowdown.
- _Trade-off:_ a little more internal complexity; `nextState` must only receive moves already proven legal, which is why it isn't exported.

### E. Correctness

**9. Several independent checks, not one**

- **Perft** on five standard positions catches move-generation bugs.
- **Cross-checking with chess.js** (dev dependency only): 200 random games compare legal moves, FEN and status in every position (#130).
- **Whole games** through the public API: known games, and Stockfish playing both sides to the end (#130).
- **Focused rule tests**, e.g. castling rights (#129), and unit tests for every exported function.
- **Lint and types:** ESLint size and complexity limits, and JSDoc type checking ([ADR 0009](0009-jsdoc-typechecking-and-code-reports.md)).
- _Trade-off:_ the chess.js comparison uses three chess.js internals to run fast enough. chess.js is pinned, and the test fails loudly if an upgrade renames them.

### F. What stays outside the engine

**10. Stockfish lives in `src/bot`, behind an adapter**

- `createStockfishBot()` takes a FEN and returns a UCI move. The app passes the engine's FEN to the bot and plays its reply through `applyMove`; the engine knows nothing about the bot.
- Strength: presets `easy`, `medium`, `hard`, `max`, or a custom `{ skill: 0–20 }` or `{ elo: 1320–3190 }`.
- We ship the **lite, single-threaded** Stockfish build: a smaller download, and it runs on GitHub Pages, which can't send the headers the multi-threaded build needs.
- _Trade-off:_ the lite build plays somewhat weaker than full Stockfish, which is still far stronger than our players need.

**11. No runtime dependencies**

- The engine ships nothing but its own code: 6.5 KB min+gzip.
- _Trade-off:_ we maintain the rules ourselves, which is why the checks in 9 exist.

## Consequences

**Positive**

- Bugs are easy to reproduce: every failure is an input and an output, with no hidden state.
- A bad or malicious record can't crash a client; it becomes a `Result` that the AT layer turns into a reject record.
- Undo and replays get history for free: old states stay valid.
- Online play needs no draw-claim or game-end handshake beyond writing the result.
- The core can be optimized or replaced behind `index.js` without changing callers.

**Negative**

- A new state per move costs some allocation.
- Callers must check `result.ok` and follow the throw-or-`Result` table.
- Automatic draws differ from official over-the-board rules.
- We own the chess rules, and must keep the tests in 9 up to date.

## Alternatives considered

| Option                       | Why not                                                                                                                                                         |
| :--------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **chess.js**                 | A mutable `Chess` object that stores its own history, which clashes with pure, snapshot-based states. About twice our bundle size. Kept as a dev dependency to check our results in tests. |
| **chessops** (lichess)       | Fast and well tested, with the same GPL-3.0-or-later license as our project, so licensing is not the issue. We chose to build our own for the course's process goals; its main gain would be raw move generation, which players don't notice, while our API rules (1, 2, 6) would still cost the same. |
| **Our own engine** (chosen)  | Fits the course's goals and the pure API above, with no runtime dependency. Because callers only use `index.js`, swapping the core stays possible.              |

## Performance

Measured with the #50 benchmark on 2026-12-02 (AMD Ryzen 7 9800X3D, Node, 5 rounds), against chess.js 1.4.0 on the same machine:

| Task                                 | Times faster than chess.js |
| :----------------------------------- | -------------------------: |
| Check a legal move (`isValidMove`)   |                       ~65× |
| Perft, start position, depth 4       |                       ~32× |
| Legal moves, start position          |                       ~22× |
| Apply a move mid-game (`applyMove`)  |                       ~17× |
| Replay 200 games                     |                       ~14× |
| Game status (`getGameStatus`)        |                       ~11× |
| Replay 200 games from PGN            |                        ~2× |

- **Size:** 6.5 KB min+gzip for the engine, vs 12.8 KB for chess.js.
- chessops is faster than us at raw move generation (perft, legal moves); the safety rules above cost some speed, which we accept.
