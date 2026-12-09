# ADR 0020: Remove the Chessground demo page

- **Status:** Proposed
- **Date:** 2026-12-09
- **Deciders:** James
- **Related:** [ADR 0017](0017-play-screen-replaces-the-demo-page.md) (kept the demo as a test page), [ADR 0004](0004-chessground-demo-testing.md), [ADR 0011](0011-playwright-e2e-tests.md), [Play screen spec](../specs/play-screen.md)

## Context

ADR 0017 made the Play screen the place to play and kept the demo page (`src/app/chessground-demo/`)
as a test page, because it had Player vs Player and was the simplest place to try a shared module.
Nothing in the app links to it. Its `main.js` (961 lines) had its own copy of the bot game loop
and of online play, and it was the only page with the version footer. The shared modules it used
now live in `src/app/game/`. Keeping it means a second page to build, deploy, test and keep in
step with every shared change.

## Decision

- **Delete the demo page**: `src/app/chessground-demo/`, its Vite entry, `e2e/demo.spec.js` and
  `docs/specs/chessground-demo.md`. It stays in git history.
- **Port the demo-only e2e coverage to the Play screen** in `e2e/play-board.spec.js`: castling,
  en passant, check and the can't-move feedback, material, the promotion picker, checkmate, the
  game-over panel's focus, and Resign's reset.
- **Script the computer in those tests** with `e2e/fakeBot.js`, which serves a tiny UCI worker in
  place of Stockfish, so a test can play a known line.
- **Show the version on the sign-in page's footer**, the page every player sees first.

## Consequences

**Positive**

- One page plays chess, so a feature or fix has one place to go and one checklist.
- About 1,000 fewer lines of app code and a faster e2e run.
- Computer games can be tested move by move without depending on Stockfish's choices.

**Negative**

- Player vs Player on one device is gone. Nobody uses it in the app, but it would have to be
  rebuilt on the Play screen if wanted.
- Tests that played both sides from the start (threefold repetition, out-of-turn moves) now rely
  on the engine's unit tests; the e2e suite no longer checks them in a browser.
- ADR 0004's demo-specific checklist and ADR 0017's "keep the demo" decision are history only.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| Keep the demo page as a test page (ADR 0017) | Its online and bot code were copies of the Play screen's, with no e2e coverage of its online mode, so it cost upkeep without testing the real page. |
| Rebuild Player vs Player on the Play screen first | Not needed for the course deadline; it can come back from git history if the team wants it. |
