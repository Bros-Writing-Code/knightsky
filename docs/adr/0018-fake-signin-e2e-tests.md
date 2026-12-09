# ADR 0018: Fake the signed-in account in the e2e tests

- **Status:** Proposed
- **Date:** 2026-12-08
- **Deciders:** Welo
- **Related:** [ADR 0011](0011-playwright-e2e-tests.md) (Playwright e2e tests), [ADR 0007](0007-atproto-oauth-sign-in.md) (OAuth sign-in), [ADR 0014](0014-login-and-home-entry.md), #235, #237, [e2e/README.md](../../e2e/README.md)

## Context

My games and Profile send signed-out visitors to sign in (ADR 0014), so the e2e tests from
ADR 0011 could only check that redirect. #235 connected My games to the player's real game
records, and #237 added the player's picture, and neither had a browser test.

A real sign-in is OAuth (ADR 0007): the browser goes to the player's server, where a person types
a password. Doing that in tests would need a real account, its password stored in CI, and
Bluesky's servers being up on every run. ADR 0011 already says the tests use no real PDS.

## Decision

- **Swap out `auth.js` in signed-in tests.** When the page asks the dev server for
  `src/atproto/auth.js`, the test (`e2e/signedIn.js`) answers with a stand-in that has the same
  exports. `initAuth()` returns a session for a made-up account, and the session's requests go to
  a fake server address. Every other module runs unchanged.
- **The test answers every request the session makes:** the account lookup (`plc.directory`), the
  fake server, and the Bluesky profiles. Each test chooses the game records and profiles it needs,
  or leaves a request unanswered to test a failure. The live-update connection (Jetstream) opens
  but sends nothing (until ADR 0019).
- **The fake server only answers reads.** It lists and reads the records a test gives it, and
  refuses writes. (Replaced by [ADR 0019](0019-fake-server-accepts-writes-e2e.md): it now accepts
  writes and sends Jetstream events.)
- **Nothing is shared between tests.** Each test sets up its own account, records and profiles.

## Consequences

**Positive**

- Signed-in pages get browser tests with no real account, no password in CI, and no dependence
  on Bluesky.
- The app's own code is what gets tested: the game watcher, the online games store, the record
  checks and the page. Only the sign-in and the servers are fake.
- Each test sets up exactly the state it needs, such as an accepted game where it is my move,
  and the result is the same on every run.

**Negative**

- **It only works with the dev server,** which serves `auth.js` as a file of its own. In a
  production build `auth.js` is bundled with the rest, so these tests can't run against
  `vite preview`, the option ADR 0011 left open.
- **The stand-in has to match `auth.js`.** If `auth.js` gains or renames an export, or
  `getProfile` changes, the stand-in in `e2e/signedIn.js` must change too, or pages fail to load
  in the tests.
- **The fake server answers like a real PDS only as far as we wrote it.** A real server could
  behave differently (paging, errors), and only hand-testing with a real account catches that.
- Sign-in itself (OAuth) stays untested in the browser.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| **A real test account** | Needs the password in CI, fails when Bluesky is down, and leaves records on a real server. Its tokens can't be saved and reused, because the session's key can't be copied out of the browser. |
| **A test-only switch in the app** (such as `?e2e-session=`) | Puts test code in what players get, and needs an app change for each page. |
| **Leave signed-in pages to hand-testing** | #235 and #237 would have no browser tests. |