# E2E tests: not covered yet

What the browser tests in this folder don't check yet, and why. Run them with
`npm run test:e2e`; the decision to use Playwright is [ADR 0011](../docs/adr/0011-playwright-e2e-tests.md).

## Needs a signed-in player

The tests never sign in. Covering these needs a fake session (for example, answering the request
for `src/atproto/auth.js` from the dev server with a fake), a fake PDS that keeps records in
memory, and a faked Jetstream websocket (`page.routeWebSocket`). Building that once would cover
everything in this section.

- **My games:** signed-out visitors are sent to sign in (ADR 0014), and that is tested. Since #235
  it lists the player's real online games, so loading, error recovery and pagination need a
  signed-in player and a fake PDS.
- **Invites (#224, #225):** sending an invite, Copy invite link, Cancel invite with two clicks, the
  invite leaving the list in other tabs, and opening a cancelled invite's link.
- **Accepting an invitation:** signing in from the invitation page and landing in the game.
- **Online play** (`/play.html`, the "Online" items of the
  [Play screen checklist](../docs/specs/play-screen.md)): the game list, moves reaching the
  opponent, premoves on the opponent's turn, Offer draw and Accept draw, Resign, and no Undo, Hint,
  Custom Elo or New game.
- **Profile page** while signed in.

## Needs a decision

- **Timeouts and a background tab:** a 1+0 game running out, and the clock after 30 seconds in
  another tab. Waiting for real takes too long; Playwright's `page.clock` could fake the time.

## Left to hand-testing

- Positions that depend on the computer's replies: en passant against it and threefold
  repetition.
- Sounds, the look (font, colours), and VoiceOver.

## To check

- **Focus after the game-over panel on the Play screen:** Escape or Close should put focus back,
  but Resign, where focus would go, is disabled once the game ends. Check it by hand before
  writing a test.

