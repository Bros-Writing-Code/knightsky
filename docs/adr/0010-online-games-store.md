# ADR 0010: Referee and store for online games

- **Status:** Proposed
- **Date:** 2026-12-01
- **Deciders:** Atproto and UI teams
- **Related:** #62, [ADR 0001](0001-move-record-format.md), [ADR 0008](0008-multi-game-listener.md), [`src/app/online/`](../../src/app/online/)

## Terminology

| Term | Meaning |
| :--- | :--- |
| **Agreed history** | The moves both players accept: the longer of my record's PGN and the opponent's last accepted PGN. My record does not count while the opponent rejects it. |
| **Referee** | The check a client runs on every new version of the opponent's record before accepting it (ADR 0001). |

## Context

`watchGames` reports records and knows no chess (ADR 0008). The engine knows chess and no records. Something has to join them for online play: check every opponent update, write reject records, write the player's moves, and keep many games ready for the board.

The listener's copy of my record lags behind my own writes: it only changes when the write comes back over Jetstream. Refereeing against it causes three bugs:

- the board snaps back after a move;
- the next write fails with `StaleRecord`;
- an opponent reply that arrives before that echo looks like two new moves, and is rejected as `badPrev`.

## Decision

- `src/app/online/referee.js` is a pure function. It judges an opponent record against the agreed history, checking in ADR 0001 order: `wrongTurn`, `badPrev`, `illegalMove`, `badFEN`, `noDrawOffer`, then `badTermination`.
- `src/app/online/onlineGames.js` is the store. It wraps `watchGames` and the record writer and gives the UI one `OnlineGame` view per game.
- The store keeps its own copy of my latest record. Record writes now resolve the full new record (`{ uri, cid, value }`). A move shows at once and is taken back if the write fails. A snapshot is only taken as a change to my record if its CID was never seen before (a write from another tab).
- Updates that add no move are accepted:
  - a draw offer;
  - a resignation;
  - conceding a mate I delivered;
  - a record still one move behind mine.
- A new reject reason, `badTermination`, is added for `ended` records whose `termination` or `result` the board contradicts. The lexicon's `knownValues` list is open, so older records stay valid.
- Each bad opponent version gets one reject record per session. A record naming another player is reported, not rejected, because it is not part of this game.
- If my current version is rejected, the board goes back to the opponent's position, so the player moves again and the next write replaces the bad move.
- The online code loads only after sign-in.

## Consequences

**Positive**

- One place decides what is accepted, and it is unit-tested without a network.
- The UI reads one view per game, ready for the board and for the game list on the home screen.

**Negative**

- Reject records are deduplicated only within a session, so a reload can send a second reject for the same version.
- `timeout` and unknown terminations are only checked for presence until clocks land (#64, #65), so online games are untimed.
- The engine reports an unparsable PGN and an illegal last move with the same code, so both are rejected as `illegalMove`.
- Main bundle +7 KB gzip (PGN replay and the online UI). The listener's chunk (54 KB gzip) loads after sign-in.

## Alternatives considered

| Alternative | Why rejected |
| :--- | :--- |
| Referee against the listener's `myRecord` | Wrong whenever my write has not echoed yet (see Context). |
| Put the referee in `watchGames` | ADR 0008 keeps the listener chess-free. |
| Put the referee in the engine | The engine stays free of record formats; it already gives `nextMove` and `replayPGN`. |
