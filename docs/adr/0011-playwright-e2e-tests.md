# ADR 0011: Test the demo in a real browser with Playwright

- **Status:** Proposed
- **Date:** 2026-12-02
- **Deciders:** Welo Gosline-Niheu
- **Related:** [Issue #52](https://github.com/Bros-Writing-Code/knightsky/issues/52), [ADR 0004](0004-chessground-demo-testing.md) (superseded in part), Issue #79 (promotion picker)

## Terminology

| Term | Meaning |
| :--- | :--- |
| **Browser test** | A Playwright test that opens the app in a real browser and plays it with mouse clicks. Also called an end-to-end (e2e) test. |
| **Page wiring** | `main.js`: the code that turns clicks into moves and keeps the board, status line, clocks and bot in step. |

## Context

ADR 0004 chose not to automate browser tests, because the demo might be thrown away after #13. The chessground demo is now the app, so a bug in its page wiring breaks real games.

Unit tests cover the engine, `game.js` and `clock.js`, but nothing checks `main.js`. While writing the first browser tests we hit a timing gap between chessground and `main.js` that unit tests could not have shown.

## Decision

- Use Playwright (`@playwright/test`, pinned) for browser tests in `e2e/`. `npm run test:e2e` runs them; `npm test` stays Vitest only.
- Run Chromium only, against `npm run dev` on 127.0.0.1, so sign-in uses the ATProto loopback client.
- Cover the #52 checklist (Fool's Mate, an illegal move, promotion, and a move against Stockfish), plus the board checks from the [demo spec](../specs/chessground-demo.md#testing) that need no code change, no real waiting, no race with the bot and no real PDS. Those checks stay manual in the spec.
- Drive the board the way a player does: click squares by position, and wait for the status line to change after each move.
- Add a blocking `e2e` job to CI. Deploys wait for it, and a failure uploads the Playwright report.

## Consequences

**Positive**

- CI catches wiring bugs in `main.js`, such as a move that never reaches the game or a bot that never replies.
- The by-hand board checklist from ADR 0004 is now mostly automated. The manual list in the spec is down to timeouts, the background tab, bot races, sign-in, and one game in another browser.

**Negative**

- CI takes longer: every run installs Chromium and plays several games.
- Reading the board relies on chessground internals that are not a public API: the `cgKey` on each element, redrawing on the next animation frame, and hiding unused highlight squares with `display: none`. A chessground upgrade may break `e2e/board.js`.
- Firefox, Safari and the production build are not tested.
- One retry in CI can hide a flaky test; the report still marks such tests as flaky.

## Alternatives considered

| Alternative | Why rejected |
| :--- | :--- |
| **Keep checking by hand (ADR 0004)** | Relies on someone running the checklist, and missed timing bugs. |
| **All browsers (Chromium, Firefox, WebKit)** | Triples CI time; chessground already handles browser differences. |
| **Test the production build with `vite preview`** | Needs a build before the tests. Can be switched later in `playwright.config.js`. |
| **Cypress** | It could cover the same #52 checklist, so it offers nothing we need that Playwright lacks. With the course deadline, rewriting working tests, helpers and the CI job for another tool would cost time and gain nothing. |

## Verification

Locally, `npm run test:e2e` passes all 18 tests, including choosing and cancelling in the promotion picker from #79. Lint, format check, unit tests, type check and build pass.

GitHub verification is pending: confirm the `e2e` job runs on the PR and that `deploy` waits for it.
