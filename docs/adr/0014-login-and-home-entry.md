# ADR 0014: Use a root login entry and a separate home page

- **Status:** Proposed
- **Date:** 2026-12-04
- **Deciders:** UI team
- **Related:** Issue #67, [ADR 0007](0007-atproto-oauth-sign-in.md), [Deployment](../deployment.md)

## Context

Knightsky needs a clear sign-in flow using the existing AT Protocol OAuth client. The app is hosted as static files on GitHub Pages, and the current chessground demo already supports playing against a bot. The full home page is not implemented yet.

## Decision

- Make the root page the sign-in and OAuth callback entry. It restores or completes the session with the existing OAuth client.
- When a session is available, open `home.html`. The temporary home page restores the session, shows the account and offers sign out. The full home page can replace this view later.
- Send visitors without a valid session from the home page back to sign in. Offer a separate guest link to the existing bot demo.
- Build the login page, home page and demo as Vite entries. Keep the OAuth client ID and callback rooted at the application base URL, including in local loopback development.

## Consequences

**Positive**

- The login and home pages have clear responsibilities while sharing the existing OAuth session.
- Guests can play the existing bot without an account.
- Static HTML entry points work with GitHub Pages and do not require a server-side router.

**Negative**

- The home page is a temporary placeholder and will need further UI work.
- Each page load restores the session, and the pages must remain on the same origin to share browser storage.
- Adding pages requires maintaining Vite build entries; arbitrary deep links still need a routing solution.
