# ADR 0011: Test the app in a real browser with Playwright

- **Status:** Proposed
- **Date:** 2026-12-02
- **Deciders:** Welo Gosline-Niheu
- **Related:** [Issue #52](https://github.com/Bros-Writing-Code/knightsky/issues/52), [ADR 0004](0004-chessground-demo-testing.md) (superseded in part), Issue #79 (promotion picker), [ADR 0017](0017-play-screen-replaces-the-demo-page.md)

## Terminology

| Term | Meaning |
| :--- | :--- |
| **Browser test** | A Playwright test that opens the app in a real browser and plays it with mouse clicks. Also called an end-to-end (e2e) test. |
| **Page wiring** | The page code that turns clicks into moves and keeps the board, status line, clocks and bot in step: `main.js` for the demo, `knightsky/play.js` and `knightsky/botGame.js` for the guest game on the Play screen. |

## Context

ADR 0004 chose not to automate browser tests, because the demo might be thrown away after #13. The chessground demo is now the app, so a bug in its page wiring breaks real games.

Unit tests cover the engine, `game.js` and `clock.js`, but nothing checks the page wiring. While writing the first browser tests we hit a timing gap between chessground and `main.js` that unit tests could not have shown.

Since then the Play screen has replaced the demo page as the place to play (ADR 0017), and new players first meet the app through the sign-in page or an invitation link. Those pages need the same checks.

## Decision

- Use Playwright (`@playwright/test`, pinned) for browser tests in `e2e/`. `npm run test:e2e` runs them; `npm test` stays Vitest only.
- Run Chromium only, against `npm run dev` on 127.0.0.1, so sign-in uses the ATProto loopback client.
- Cover the #52 checklist (Fool's Mate, an illegal move, promotion, and a move against Stockfish), plus the board checks from the [demo spec](../specs/chessground-demo.md#testing) that need no code change, no real waiting, no race with the bot and no real PDS. Those checks stay manual in the spec.
- Also cover what a player can reach without signing in, one spec file each:
  - `demo.spec.js`: the demo page (local 1v1 and vs. Stockfish).
  - `play-bot.spec.js`: the guest game against the computer on the Play screen.
  - `invite.spec.js`: opening an invitation link while signed out.
  - `signed-out.spec.js`: the sign-in page, pages that need an account, and the version in the footer.
- Never reach a real server. Every spec file refuses requests that leave `127.0.0.1` (including Google Fonts), and a test that needs an outside answer, such as an invitation record, fakes it with `page.route`. A slow or failing outside service can't fail a test or hold up a deploy.
- Don't wait for time to pass. A check that needs time to pass, such as a 1+0 game running out, fakes the page's clock with `page.clock` and skips ahead.
- Keep what isn't covered yet, and why, in [`e2e/README.md`](../../e2e/README.md).
- Drive the board the way a player does: click squares by position, and wait for the status line to change after each move.
- Add a blocking `e2e` job to CI. Deploys wait for it, and a failure uploads the Playwright report.

## Consequences

**Positive**

- CI catches page wiring bugs, such as a move that never reaches the game or a bot that never replies.
- The by-hand board checklist from ADR 0004 is now mostly automated. The manual list in the spec is down to timeouts, the background tab, bot races, sign-in, and one game in another browser.

**Negative**

- CI takes longer: every run installs Chromium and plays several games.
- Faked answers can drift from the real servers. If plc.directory, a PDS or Bluesky's AppView changes what it returns, the tests keep passing against the old fake. (A change in what the app requests does fail the tests, because an unanswered request is refused.)
- The fake clock only reaches the page. The computer runs in a worker that keeps real time, so a test waits for its reply before skipping ahead. It also can't recreate how a background tab slows the page's timers, so that part stays a hand check.
- Sign-in is tested only up to where it would leave for the player's server: the form, an empty handle, and an unknown handle (with Bluesky's lookup faked). A successful sign-in is not tested on purpose: Playwright could drive Bluesky's sign-in page, but that needs a real account with its password in CI and Bluesky's servers up on every run, which breaks the no-real-server rule above.
- Pages that need a signed-in player use a faked account (ADR 0018), which covers My games and the profile pictures. A fake server that accepts writes and plays the opponent (ADR 0019) covers invites and online play.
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

`npm run test:e2e` passes all 77 tests in 4 files, locally and in the `e2e` job on the PR. Lint, format check, unit tests, type check and build pass.

In `.github/workflows/ci.yaml`, `deploy` lists `e2e` in its `needs`, so a failing browser test blocks the deploy.
