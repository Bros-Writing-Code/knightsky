# Knightsky — entire project

This project’s pages, files, and uploads as this browser tab had them at export.
Anything left out is listed below.

## Contents

- `ChallengeCorrespondence.dc.html`
- `ChallengeCustom.dc.html`
- `ChallengeModal.dc.html`
- `Game.dc.html`
- `Home.dc.html`
- `HomeMaroon.dc.html`
- `HomeMultiLive.dc.html`
- `HomePurple.dc.html`
- `Invite.dc.html`
- `Main.dc.html`
- `Profile.dc.html`
- `canvas.json` — the canvas: its pages, where each artboard sits, its notes and shapes
- `_runtime/` — what runs the pages in a browser; not part of the design

## Viewing

To view a page, start a local web server in this folder (for example `python3 -m http.server`), then open an artboard’s `.dc.html` file through it. Opening the file directly may not work, because some browsers block its scripts.

## Left out of this export

The export never includes hidden files (files whose names start with a dot) or
files the editor keeps for its own use.

## Summary

Here's what we've decided for Knightsky so far:

**Product**
- Knightsky is an AT Protocol chess app that runs entirely in the browser. People sign in with their Bluesky/Atmosphere handle, and games are saved as records in each player's own PDS.
- **Cut for now:** following and followers (including the activity feed), open seeks, and the "Challenges for you" inbox.
- Both game types are in: **live** games with a chess clock and **correspondence** games measured in days per move.

**Look**
- Dark "night sky" theme with a blue-grey board, built as desktop web pages that still work on a phone.

**Navigation**
- The nav is now just **Play** (the board screen) and **My games** (the home screen), plus your profile avatar.

**Login**
- Only the sign-in card remains, centered on the page: enter your handle, or play the computer without signing in. The feature list on the left is gone.

**My games**
- **Live now** is at the top: one large card per live game, with both clocks and a "Back to the board" button. We expect one, or at most two, live games at a time.
- The **Start a game** card (Challenge a player, Play the computer) sits in that same row.
- **Correspondence** is below: equal-sized cards sorted by urgency (your move first, least time left first). Anything under 24 hours is highlighted in orange.

**Challenge a player modal**
- **Opponent:** type a handle, or pick from your recent opponents.
- **Color:** White, Random or Black.
- **Time control:** a Live / Correspondence switch.
  - Live has three presets plus Custom: Bullet 1 min, Blitz 5 min (the default), Rapid 10 min.
  - Increment is hidden behind defaults (+1, +3 and +5 sec) and can be changed, with a ? tooltip explaining it.
  - Correspondence offers 1, 2, 3, 5, 7 or 14 days per move.
- There's also an option to share an invite link.

**Accept invite**
- The page someone lands on from an invite link: who challenged them, the game terms, the board from their side, and Accept or Decline. If they're signed out, they sign in with their handle first.

**Still open**
- What My games shows when nothing is live.
- The modal's form stays visible after you send a challenge. An earlier edit pulled it out of its show/hide wrapper, and it hasn't been put back.
- The increment defaults are my picks, waiting on your OK.
- Placeholders left to fill in: your DID, your PDS host, your win/loss numbers, and the invite link ID.

I can turn this into a doc for your team if that's useful.
