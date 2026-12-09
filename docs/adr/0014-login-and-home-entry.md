# ADR 0014: Use a root login entry and open My games after sign-in

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** UI team
- **Related:** Issues #67 and #208, [ADR 0007](0007-atproto-oauth-sign-in.md), [Deployment](../deployment.md)

## Context

Knightsky needs a clear sign-in flow using the existing AT Protocol OAuth client. The app is hosted as static files on GitHub Pages, and guests can play against a bot without an account. The first version opened a temporary home page after sign-in, because My games, Profile and Play did not exist yet. #208 replaced it with those pages.

## Decision

- Make the root page the sign-in and OAuth callback entry. It restores or completes the session with the existing OAuth client.
- When a session is available, open My games (`knightsky/my-games.html`). Profile shows the account and the friend leaderboard, and offers sign out.
- Send visitors without a session from My games and Profile back to sign in. If restoring the session fails, stay on the page: Profile shows a sign-in link, and My games shows one when the player opens the challenge dialog. Play stays open to guests, and the login page links to a game against the computer.
- After accepting an invitation, open that game on Play.
- Build the login page, My games, Profile, Play and the old demo as Vite entries. Keep the OAuth client ID and callback rooted at the application base URL, including in local loopback development.

## Consequences

**Positive**

- The login page, My games, Profile and Play have clear responsibilities while sharing the existing OAuth session.
- Guests can play against the bot without an account.
- Static HTML entry points work with GitHub Pages and do not require a server-side router.

**Negative**

- My games still shows sample games, so its cards open Play without selecting a game (#209).
- Each page load restores the session, and the pages must remain on the same origin to share browser storage.
- Adding pages requires maintaining Vite build entries; arbitrary deep links still need a routing solution.
