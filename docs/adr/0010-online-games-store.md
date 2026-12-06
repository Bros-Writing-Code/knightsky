# ADR 0010: Store for online games

- **Status:** Proposed
- **Date:** 2026-12-01 (updated 2026-12-05 to use `respondToOpponent`)
- **Deciders:** Atproto and UI teams
- **Related:** #62, [ADR 0001](0001-move-record-format.md), [ADR 0008](0008-multi-game-listener.md), [`src/app/online/`](../../src/app/online/), [`src/atproto/respond.js`](../../src/atproto/respond.js)

## Terminology

| Term | Meaning |
| :--- | :--- |
| **Agreed history** | The moves both players accept: the longer of my record's PGN and the opponent's last accepted PGN. My record does not count while the opponent rejects it. |
| **Referee** | The check a client runs on every new version of the opponent's record before accepting it (ADR 0001). |

## Context

`watchGames` reports records and knows no chess (ADR 0008). `respondToOpponent()` in `src/atproto/respond.js` (#116, #118) is the referee: given my record and the opponent's, it decides whether their update is a move, a draw offer, a game end or a reject. Something still has to join them for the board: keep many games, write the player's moves, write reject records, and track my own latest record.

The listener's copy of my record lags behind my own writes: it only changes when the write comes back over Jetstream. Refereeing against it causes three bugs:

- the board snaps back after a move;
- the next write fails with `StaleRecord`;
- an opponent reply that arrives before that echo looks like two new moves, and is rejected as `badPrev`.

## Decision

- `src/app/online/onlineGames.js` is the store. It wraps `watchGames` and the record writer and gives the UI one `OnlineGame` view per game.
- The store judges each new opponent version with `respondToOpponent(entry.mine, record)`, passing its own copy of my record rather than the listener's. It does not judge anything itself.
- A record still one move behind mine that does not claim an end is the normal state while the opponent hasn't answered my latest move (for example after a reload), and any draw offer in it was declined by that move. `respondToOpponent` returns `none` for it. The store first skipped it itself, because `respondToOpponent` used to reject it as `badPrev`; that check now lives in the referee.
- The store keeps its own copy of my latest record. Record writes resolve the full new record (`{ uri, cid, value }`). A move shows at once and is taken back if the write fails. A snapshot is only taken as a change to my record if its CID was never seen before (a write from another tab).
- Each bad opponent version gets one reject record per session. A record naming another player is reported, not rejected, because it is not part of this game.
- If my current version is rejected, the board goes back to the opponent's position, so the player moves again and the next write replaces the bad move.
- The online code loads only once a session is restored.

## Consequences

**Positive**

- One referee for the whole client, so the board and the reject records can't disagree.
- The UI reads one view per game, ready for the board and for the game list on the home screen.

**Negative**

- Reject records are deduplicated only within a session, so a reload can send a second reject for the same version.
- Writing my side of a game end (#118) and timeout claims (#64, #178) are not wired into the store yet.
- Main bundle +7 KB gzip (PGN replay and the online UI). The listener's chunk (54 KB gzip) loads after sign-in.

## Alternatives considered

| Alternative | Why rejected |
| :--- | :--- |
| A separate referee in `src/app/online/` | It duplicated `respondToOpponent` and reached different verdicts on 7 of 13 test records (PR #174 review). |
| Referee against the listener's `myRecord` | Wrong whenever my write has not echoed yet (see Context). |
| Put the referee in `watchGames` | ADR 0008 keeps the listener chess-free. |
