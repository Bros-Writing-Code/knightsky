# ADR 0015: Rank friends by Elo from games both players' records confirm, with no backend

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Russel
- **Related:** #70, #74, ADR 0001, ADR 0012, [src/atproto/README.md](../../src/atproto/README.md)

## Terminology

| Term | Meaning |
| :--- | :--- |
| Mutual | A Bluesky account the player follows that follows them back. Mutuals are the player's "friends". |
| Confirmed game | A finished game whose two records (the challenger's and the accepting player's) agree on the result. |
| Elo | A rating where beating a stronger player gains more points than beating a weaker one. |

## Context

#70 asks for a friend leaderboard without a backend server, and leaves the ordering open ("Win loss record? ELO?"). Every game lives as two records, one in each player's own repo. A record's `result` and `termination` are its owner's claims ([ADR 0001](0001-move-record-format.md)): anyone can write "I won" to their own repo.

## Decision

1. **No backend.** The browser reads mutuals from Bluesky's public AppView and each player's games from their own PDS, then computes everything locally on each view.
2. **Count only confirmed games.** A game counts when both records exist and agree: each names the other's owner as the opponent, the colors differ, the termination matches and the results are opposite. The accepting player's `challenge` link pairs the two records.
3. **Rank by Elo.** Everyone starts at 1200; confirmed games are replayed oldest first (ordered by the challenger's record key, a timestamp) with K = 32. Wins, losses and draws are shown next to the rating, and fewer than 5 games is marked provisional. Ties are broken by games played, then DID, so the order is stable.
4. **Count only games between players on the list** (me and my mutuals). Otherwise a friend could raise their rating by playing, or faking, games against a second account they control, since both records would agree. A second account only counts if I follow it and it follows me back.
5. **List only mutuals who play.** A mutual appears once their repo has at least one Knightsky game record (finished or not); I'm always listed. Otherwise the board shows every Bluesky mutual, most of whom never played (raised by James on #144).
6. **Cap the reads.** At most 50 mutuals and 200 records per repo. A repo that can't be read is left out and reported, instead of failing the whole leaderboard.

## Consequences

**Positive**

- No server to build, host or trust; it fits the project's "your data in your repo" design.
- Faked wins don't count: a win needs the loser's own record to concede it, and the loser must be on my list.
- Only repos on the list are read, so it loads faster than reading every opponent.
- Elo rewards beating strong players, not just playing many games.

**Negative**

- It's a "friend Elo": ratings come from the games a client can read, so two players may see slightly different numbers, and it isn't comparable with lichess or chess.com ratings.
- Every view re-reads up to about 50 repos, so it takes a few seconds and depends on those PDSs being reachable.
- The caps can leave out mutuals or older games for very active players.
- Games against people who aren't my mutuals don't count, even real ones, so a friend's rating here can differ from what they see on their own leaderboard.
- A game the loser never marks as ended doesn't count for the winner either.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| Rank by wins, then win rate | Simpler, but rewards playing many games over beating strong players. Wins/losses/draws are still shown next to the rating. |
| Trust each player's own results | Anyone could post fake wins to their own repo. |
| Count games against anyone a friend played (reading their opponents' repos to confirm) | More games count, but a friend could farm Elo from a second account (raised by James on #142). |
| A server that stores ratings | One global rating, but needs hosting and becomes a central authority, which the project avoids. |
