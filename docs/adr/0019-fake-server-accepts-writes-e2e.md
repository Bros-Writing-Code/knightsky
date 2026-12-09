# ADR 0019: The e2e tests' fake server accepts writes and plays the opponent

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** James
- **Related:** [ADR 0018](0018-fake-signin-e2e-tests.md) (faked signed-in account), [ADR 0011](0011-playwright-e2e-tests.md), [ADR 0012](0012-invite-writes-and-acceptance-keys.md), [online games guide](../specs/online-games-integration.md), [e2e/README.md](../../e2e/README.md)

## Context

ADR 0018 gave the signed-in tests a fake server that only answers reads, and a Jetstream
connection that sends nothing. Most of the app's core flows write a record or wait for the
opponent's next one: sending, cancelling and accepting invites, moves, draws, Resign and ending a
game on time. None of them could be tested in the browser.

## Decision

- **One stateful fake PDS per test** (`e2e/fakeServer.js`). It holds every player's records and
  answers `listRecords`, `getRecord`, `describeRepo`, `createRecord`, `putRecord` and
  `deleteRecord`. Writes check `swapRecord` like a real PDS (`InvalidSwap`), and only the
  signed-in player's repo can be written from the page. Record keys are TIDs from the real time
  and CIDs have the real format, so the app's own checks pass.
- **A fake Jetstream feed.** Every change, the page's or the test's, goes out as a Jetstream commit
  to each open page that follows that DID, the way a real echo or opponent commit arrives.
- **The test plays the opponent** (`e2e/games.js`) by writing the opponent's own records through
  the same server. Positions come from our engine, as the opponent's copy of the app would work
  them out. The page still checks every opponent record with `respond.js`.
- **Tests assert on the server**: what the page wrote is read back from the fake server, not
  only from the screen.
- `signInAsPlayer` returns the server. Passing the same server to a second page gives two tabs of
  one player.

## Consequences

**Positive**

- Invites, moves, rejects, draws, Resign and timeouts get browser tests, with the app's real
  writer, store, listener and referee running.
- A test can set up a race on purpose, such as Bob accepting an invite that the page doesn't know
  about yet, by changing the server without telling the feed.

**Negative**

- More fake behaviour can drift from a real PDS and Jetstream (paging, rate limits, errors other
  than `InvalidSwap`, reconnects with a cursor). Hand-testing with two real accounts still
  matters.
- The opponent uses our own engine, so a bug shared by both sides (a wrong FEN, for example) is
  not caught here; the unit tests and the engine's own tests have to.
- `e2e/games.js` copies `acceptanceKey` from `src/atproto/records.js`, so a change there must be
  copied too.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| **A real local PDS** (the reference implementation in Docker) | Needs Docker in CI, a real Jetstream too, and accounts set up on every run; far slower and more to maintain for a course project. |
| **Stub the store or writer in the page** | Tests would skip the code most likely to break: the writer, the listener and the referee. |
| **Two real browser pages as the two players** | Both players would need the faked auth on the same page origin with separate sessions; doable later on top of this server, but moves through the test are simpler and faster. |
