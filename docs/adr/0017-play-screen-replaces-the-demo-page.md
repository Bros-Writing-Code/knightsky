# ADR 0017: The Play screen replaces the demo page as the place to play

- **Status:** Accepted; the demo page part superseded by [ADR 0020](0020-remove-the-demo-page.md)
- **Date:** 2026-12-07
- **Deciders:** Russel, Congke
- **Related:** #210, #188, #12, #95, #179, [Play screen spec](../specs/play-screen.md), [Chessground demo spec](../specs/chessground-demo.md), [ADR 0004](0004-chessground-demo-testing.md)

## Context

The Chessground demo page (`src/app/chessground-demo/`, #12) was built to compare Chessground
with our own board, and grew every quality-of-life feature from #95. The Play screen (`play.html`,
#188) is the app's real game page, linked from the home page, and had none of them. #210 moved
those features onto the Play screen by reusing the demo's modules (#215, #216, #218, #220) and gave
it the KnightSky look (#223). That leaves two pages that both play chess, and two decisions #210
asked to write down: what happens to the demo page, and whether the Play screen keeps the demo's
brown board.

## Decision

- **The Play screen is the place to play.** New game features go there, and the home page and
  invites link there.
- **Keep the demo page as a test page, not a product page.** It still has Player vs Player, which
  the Play screen doesn't, and it is the simplest place to try a shared module on its own. It stays
  built and deployed, but nothing in the app links to it.
- **Share code, not copies.** Both pages use the same modules: the board setup and shared features
  in `src/app/board/`, and the demo's game adapter, clock, time controls, bot strength, hint,
  low-time warning and end-of-game text in `src/app/chessground-demo/`. A fix in one of them fixes
  both pages.
- **The Play screen has its own look.** #210 first said the Play screen's board should stay the
  demo's brown one. #223 used the lavender board from the KnightSky design instead, and the team
  approved it in review, so the Play screen's board is lavender; the pieces (cburnett) and the
  readable coordinates are still the demo's. The demo page keeps its brown board and light theme.
- **The browser checklist moves to the Play screen spec.** The Play screen spec holds the checklist
  for the Play screen; the demo spec keeps its own only for the demo page.
- **Online quality-of-life features are #179.** #210 covered the game against the computer and
  online premoves, draws and resign; the rest of the online features (the game-over panel, Rematch
  and sounds for the opponent's moves) are the online half, tracked in #179.

## Consequences

**Positive**

- One page to play on, with every feature, and one place to add new ones.
- The demo page keeps working as a test bench at no extra cost, since it shares the code.
- Changing the Play screen's look can't change the demo page, and the other way round.

**Negative**

- Two pages to keep building and deploying while the demo page stays.
- Two checklists; a feature added to a shared module may need a line in both.
- The demo spec still describes features the demo has, so it must be kept in step with the shared
  modules even though nobody plays there.

## Alternatives considered

| Option | Why not |
| :--- | :--- |
| Remove the demo page now | It is the only page with Player vs Player and the easiest place to test a shared module alone; removing it the day before the code freeze would also mean moving or deleting its integration tests. It can still be removed later in a small PR. |
| Keep the brown board on the Play screen | The rest of the Play screen follows the KnightSky design, and the team approved the lavender board in #223's review. |
| Keep #210 open until #179 is done | #179 is its own issue with its own owner; #210's notes already allowed it to be the online half. |
