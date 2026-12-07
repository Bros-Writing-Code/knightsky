# ADR 0016: Work out online clocks from each player's latest move

- **Status:** Proposed
- **Date:** 2026-12-05
- **Deciders:** Adarsh, Russel
- **Related:** #64, #65, #178, ADR 0001, [src/atproto/clock.js](../../src/atproto/clock.js)

## Context

Timed online games need both players to see the same clock, and a client must be able to check a move's clock and a "won on time" claim (#178). There is no server to keep time. The game Lexicon (ADR 0001) already has an optional `clock` that holds only the owner's latest move: `remainingMs` after it, increment included, and `movedAt`. So any rule has to work from those two values, each set by the player's own device.

## Decision

- Keep the Lexicon as it is: no list of times per move.
- White's clock starts with White's first move. After that, the player to move's clock runs from the opponent's `movedAt`.
- Whose turn it is comes from the FEN of whichever record has more moves, so a client that hasn't written its reply yet still sees the right clock running.
- A player has run out of time when the time since the opponent's `movedAt` is at least their `remainingMs` plus `CLOCK_TOLERANCE_MS` (2000 ms). The tolerance covers differences between the devices' clocks and network delay.
- A new opponent move's `remainingMs` must be within the tolerance of their time at its `movedAt` plus the increment. Its `movedAt` must be a valid time between my move and now, and `remainingMs` a whole number of milliseconds. My own record decides whether the game is timed: in a timed game every opponent record must carry a clock, and in an untimed one none may. Otherwise the client rejects it with `badClock`.
- `src/atproto/clock.js` holds three pure functions: `clockState` for the board and for timeout claims, `nextClock` for the clock to write with a move, and `clockError` for checking an opponent's move. They take `now` as an argument and ignore `status`.

## Consequences

**Positive**

- No Lexicon or record change, so records written before this keep working.
- One shared function answers "how much time is left and has someone run out" for the board (#65) and for timeout claims (#178).
- Pure functions with `now` passed in are easy to test.

**Negative**

- A player can shave up to the tolerance off each move, or claim a timeout up to the tolerance early, without being rejected.
- A player whose device clock is off by more than the tolerance gets their moves rejected.
- White's first move is untimed, so White can wait any length of time before starting the game.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| A timestamp for every move in the record | It needs a Lexicon change, and the latest move is enough to check each new move as it arrives. |
| Start White's clock when the game is accepted | The acceptance has no timestamp in `clock`, and the TID in its key is set by the accepting device, which White can't check. |
| No tolerance | Ordinary clock drift and network delay would cause false `badClock` rejections and false timeouts. |
