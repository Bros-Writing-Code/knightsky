# AT Protocol Integration

Authors: James Keys and Adarsh Shetkar

## OAuth Sign In

[auth.js](./auth.js) signs a player in with their AT Protocol account. The app is a browser-only public client (no server, no secret), see [ADR 0007](../../docs/adr/0007-atproto-oauth-sign-in.md).

| Function | What it does |
| --- | --- |
| `initAuth()` | Call once on page load. Finishes a sign in redirect if the URL has one, otherwise restores the saved session. Returns the session, or `undefined` when nobody is signed in. Throws `ScopeNotGranted` (after signing out) if the session lacks the app's scope. |
| `signIn(handle)` | Sends the browser to the player's PDS to approve the sign in. The page comes back through `initAuth()`. |
| `getProfile(did)` | Looks up `{ handle, displayName? }` from Bluesky's public AppView. Needs no sign in and throws if the lookup fails. |
| `signOut(session)` | Signs the session out. |
| `onSessionDeleted(callback)` | Runs when the library deletes a session (happens on any sign out attempt, even if failed). |

The session only carries the DID (`session.sub`), so use `getProfile` to show a name. The scope (set in [scope.js](./scope.js)) lets the app create, update and delete only `app.knightsky.game` and `app.knightsky.reject` records. Locally the library's loopback client is used. In production `client-metadata.json` is generated from `SITE_URL`, see [Deployment](../../docs/deployment.md).

## Writing Records

[records.js](./records.js) writes the signed-in player's own records. Chess logic stays in the engine: `postMove` and `gameEndFields` only turn the engine's `GameState` into record fields. Every write except `cancelInvite` resolves the new version as `{ uri, cid, value }`.

| Function | What it does | Issue |
| --- | --- | --- |
| `createRecordWriter(session)` | Returns the writer below for the session from `initAuth()`. | #119 |
| `createInvite({ opponent, color, clock? })` | Writes an invitation; returns `{ uri, cid, value, link }`. `opponent` is a DID (`getProfile(handle)` returns it). | #63 |
| `acceptInvite(invitation)` | Writes an acceptance of the challenger's record: other color, same clock, `challenge` set. The acceptance's record key is derived from the invitation's key and the challenger's DID, so a player has at most one acceptance per invitation. If the player already accepted it, returns that acceptance and writes nothing, even after the game has started or ended (watchGames does not re-add an ended game, so the UI must show it as over). Otherwise refuses (`InvalidRecord`) anything but an unanswered invitation to the player with no moves. Returns `{ uri, cid, value }`. | #114 |
| `cancelInvite(myRecord)` | Deletes my invitation. First reads the opponent's repo at the acceptance key, and fails with `AlreadyAccepted` if they have accepted, or with the read's error if it can't be checked. Refuses (`InvalidRecord`) a record that isn't an open invitation, and fails with `StaleRecord` like `updateGame`. If they accept between the check and the delete, they keep a game with no opponent record. | #225 |
| `updateGame(myRecord, changes)` | Replaces my record with its value plus `changes`; a change set to `undefined` removes that field. Fails with `StaleRecord` if `myRecord.cid` is no longer the latest version, and with `InvalidRecord` if `changes` touches `opponent`, `color` or `challenge`. A write identical to the current record is a no-op on the PDS: it succeeds even from an old `myRecord` and returns the current version. | #73 |
| `reject(opponentRecord, reason, message?)` | Writes a reject record about that exact version of the opponent's record. | #73 |
| `postMove(myRecord, { pgn, state, clock? })` | Takes `appendMove`'s value and writes `pgn`, the FEN of `state`, and the status in one update: `ended` with `gameEndFields` if the move ends the game, otherwise `active` (which also withdraws or declines a draw offer). | #62 |
| `offerDraw(myRecord, { pgn, state })` / `acceptDraw(myRecord, { pgn, state })` | `drawOffered`, or `ended` / `agreement` / `draw`. Both also write the current `pgn` and `fen`, so a record isn't one move behind the opponent's (which would look like a declined offer or a changed move). | #116 |
| `resign(myRecord, { pgn, state })` | `ended` / `resignation` / `loss`, with the current `pgn` and `fen` for the same reason. | #117 |
| `inviteLink(gameUri)` / `parseInviteLink(url)` | Builds or reads `<site>/?game=<invitation AT-URI>`. | #68, #115 |
| `gameEndFields(state, myColor)` | The `status`, `termination` and `result` to write when the engine says the game is over, or `null`. Maps engine draw reasons to Lexicon values. | #118 |

Write errors are CodedErrors: `NetworkError`, `RateLimited`, `HttpError`, `InvalidRecord` (doesn't match the Lexicon, including `ended` without `termination` and `result`, or either of them without `ended`), `StaleRecord`, `NotMyRecord` (`updateGame` or `cancelInvite` got a record that isn't my game), `AlreadyAccepted` or `PdsResolutionFailed` (`cancelInvite` only) or `InvalidSubject` (`reject` got a record that isn't the opponent's game). Records are checked before writing because the PDS doesn't know our Lexicons; nothing is written when a check fails. After `createInvite` or `acceptInvite`, call `watchGames`' `add(uri)` so the new game is watched.

### Testing Invites by Hand

Invitation links (`/?game=...`) now open the invitation page (#115), which shows the inviter's name and handle, game terms, and sign-in or acceptance controls.

To test the page, follow steps 1–3 below, then open the generated link in the recipient's window. Sign in if needed and click **Accept and play** instead of running the console acceptance in step 4. Confirm that acceptance succeeds and opens the game on the Play page, and that reopening and accepting again reuses the existing record.

The numbered steps below test the record API directly using the browser console and two Bluesky accounts. They write real public records and delete them at the end.

1. Run `npm run dev` and open `http://127.0.0.1:5173/` (not `localhost`) in a normal window and in a private window. Sign in as account A in one and account B in the other. The consent screen should list only `app.knightsky.game` and `app.knightsky.reject`.
2. In each console, set `base` to `/@fs/` followed by the absolute path of this folder, e.g. `/@fs/C:/code/knightsky/src/atproto/` or `/@fs/Users/you/knightsky/src/atproto/`. Vite serves files outside the app folder that way.
3. In window A (the challenger), create an invite and watch for the answer. Use B's handle:

   ```js
   const base = '/@fs/PATH/TO/REPO/src/atproto/';
   const { initAuth, getProfile } = await import(base + 'auth.js');
   const { createRecordWriter } = await import(base + 'records.js');
   const { watchGames } = await import(base + 'watchGames.js');
   const session = await initAuth();
   const writer = createRecordWriter(session);
   const onChange = (id, change) => console.log(change.type, change.game);
   const watcher = watchGames({ myDid: session.sub, onChange, onError: console.error });
   const { did } = await getProfile('B.bsky.social');
   const invite = await writer.createInvite({ opponent: did, color: 'white' });
   watcher.add(invite.uri);
   invite.link;
   ```

4. In window B (the accepter), test `acceptInvite` directly in the console. Paste the link from step 3 into `parseInviteLink` below:

   ```js
   const base = '/@fs/PATH/TO/REPO/src/atproto/';
   const { initAuth } = await import(base + 'auth.js');
   const { createRecordWriter, parseInviteLink } = await import(base + 'records.js');
   const { createPdsReader } = await import(base + 'pds.js');
   const session = await initAuth();
   const writer = createRecordWriter(session);
   const invitation = await createPdsReader().getRecord(parseInviteLink('PASTE LINK'));
   await writer.acceptInvite(invitation);
   ```

5. Check that:
   - B gets `{ uri, cid, value }`, and window A logs `opponentUpdated` with B's acceptance within a few seconds.
   - Accepting again in B returns the same `uri` and writes nothing.
   - With a fresh invite (reload both windows and repeat steps 3 and 4, but replace the last line of step 4), `await Promise.all([writer.acceptInvite(invitation), writer.acceptInvite(invitation)])` returns the same `uri` twice. One `createRecord` fails with 500: the PDS refusing the duplicate.

   Red `401` lines on a session's first request to its PDS are the library's normal DPoP nonce retry, and a red `400` on `getRecord` means "no acceptance yet". Both are expected. The page has already called `initAuth()`; calling it again from the console is fine for testing.

6. Clean up in both windows. This deletes the signed-in account's game and reject records, up to 100 of each per run, so use test accounts. Each call returns how many it deleted; run them again until both return `0`:

   ```js
   async function wipe(collection) {
     const path = `/xrpc/com.atproto.repo.listRecords?repo=${session.sub}&collection=${collection}&limit=100`;
     const { records } = await (await session.fetchHandler(path)).json();
     for (const { uri } of records) {
       await session.fetchHandler('/xrpc/com.atproto.repo.deleteRecord', {
         method: 'POST',
         headers: { 'content-type': 'application/json' },
         body: JSON.stringify({ repo: session.sub, collection, rkey: uri.split('/').pop() }),
       });
     }
     return records.length;
   }
   await wipe('app.knightsky.game');
   await wipe('app.knightsky.reject');
   ```

### Testing Moves and Rejects by Hand

This continues the invite test with `postMove`, `updateGame` and `reject`, again in the console with two accounts. Window A's watcher reports B's changes and window B's reports A's, within a few seconds.

1. Do steps 1 to 4 of [Testing Invites by Hand](#testing-invites-by-hand), with these additions. In window A, after step 3:

   ```js
   const { appendMove } = await import(base + '../engine/index.js');
   let mine = invite;
   const theirs = () => watcher.list().find((g) => g.gameId === invite.uri).opponentRecord;
   ```

   In window B, replace the last line of step 4 with:

   ```js
   const { watchGames } = await import(base + 'watchGames.js');
   const { replayPGN } = await import(base + '../engine/index.js');
   const current = (pgn) => ({ pgn, state: replayPGN(pgn).value }); // the game as B last saw it
   const onChange = (id, change) => console.log(change.type, change.game, change.rejection ?? '');
   const watcher = watchGames({ myDid: session.sub, onChange, onError: console.error });
   let mine = await writer.acceptInvite(invitation);
   watcher.add(mine.uri);
   ```

2. In window A, move: `const move = appendMove(mine.value.pgn, 'e2e4');` then `mine = await writer.postMove(mine, move.value);`. `mine.value.pgn` is `"1. e4"`, and B logs `opponentUpdated`.
3. In window A, write from the old version with a different change: `await writer.offerDraw(invite).catch((e) => e.code)` gives `'StaleRecord'` (a red `400 InvalidSwap` on `putRecord`), and B logs nothing. Don't resend the move instead: an identical record is a no-op on the PDS and succeeds.
4. In window A, with the Network tab open, each of these gives the code shown and sends no request:

   ```js
   await writer.updateGame(mine, { status: 'ended' }).catch((e) => e.code); // InvalidRecord
   await writer.updateGame(mine, { color: 'black' }).catch((e) => e.code); // InvalidRecord
   await writer.updateGame(theirs(), { status: 'active' }).catch((e) => e.code); // NotMyRecord
   await writer.reject(mine, 'badPrev').catch((e) => e.code); // InvalidSubject
   ```

5. In window B, `mine = await writer.offerDraw(mine, current('1. e4'));`. A logs `opponentUpdated` with `status: 'drawOffered'`.
6. In window A, once `theirs().value.status` is `'drawOffered'`, `await writer.reject(theirs(), 'badFEN', 'manual test');` returns `{ uri, cid, value }`, and B logs `rejected` with that rejection. B only reports a reject of its current version, so do this before the next step.
7. In window B, `mine = await writer.resign(mine, current('1. e4'));`. A logs `opponentUpdated` with `status: 'ended'`, `termination: 'resignation'` and `result: 'loss'`.
8. Clean up with step 6 of [Testing Invites by Hand](#testing-invites-by-hand).

## Lexicon

Our overall design principle is to treat opponents' moves as untrusted user data. We always validate their moves on our client with the chess engine to ensure that we agree on the current state of the game.

### [Game](./lexicons/app/knightsky/game.json)

`app.knightsky.game` is a mutable record with a TID key. It represents an invitation when `challenge` is absent, or an acceptance when present. The owner updates the same record after a move, draw offer, or game end.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opponent` | DID string | Yes | The opposing player's DID; the record owner's DID comes from their repository. |
| `color` | String: `white` or `black` | Yes | The record owner's color. |
| `challenge` | `com.atproto.repo.strongRef` | No | Reference to the challenger's game record and its CID at acceptance. Present only on the accepting player's record and retained on later updates. |
| `pgn` | String | Yes | Full mainline move history from the standard starting position. May be empty before the first move; maximum 262,144 UTF-8 bytes. Clients must replay and validate the moves. |
| `fen` | String | Yes | Six-field position after replaying `pgn`, or the standard starting position before any moves. Must be 1–256 UTF-8 bytes. Clients must validate it against the replayed position. |
| `status` | String: `active`, `drawOffered`, or `ended` | Yes | `active`: the game is in progress. `drawOffered`: the game is in progress and the record owner offers a draw. `ended`: the record owner considers the game over. |
| `termination` | String; known values below | When `ended` | How the game ended. Other nonempty strings are also valid. Clients must verify it against the replayed history and the opponent's record. |
| `result` | String: `win`, `loss`, or `draw` | When `ended` | The outcome from the record owner's perspective. Clients must verify it. |
| `clock` | Object; fields below | No | Present in timed games, absent in untimed games. |

| `clock` field | Type | Required | Description |
| --- | --- | --- | --- |
| `initialMs` | Integer ≥ 1 | Yes | Each player's starting time in milliseconds. Set by the challenger, copied by the accepting player, and never changed. |
| `incrementMs` | Integer ≥ 0 | Yes | Milliseconds added to a player's clock after each of their moves. Set and copied like `initialMs`. |
| `remainingMs` | Integer ≥ 0 | Yes | The owner's time left in milliseconds after their latest move, including any increment. Equals `initialMs` before the owner's first move. |
| `movedAt` | Datetime | No | When the owner made their latest move. Absent before the owner's first move. A client rebuilding from the PDS uses it to work out how long the current turn has run. |

The Lexicon can't make `termination` and `result` conditionally required, so clients enforce "required when `ended`". Each player can only write their own repository, so each client marks its own record `ended` once it sees the game is over.

Each client trusts the opponent's `remainingMs` and `movedAt`, but still checks that `remainingMs` never rises by more than `incrementMs`, `movedAt` never goes backwards, and `initialMs` and `incrementMs` match the challenger's record. A player who runs out of time writes nothing, so the opponent's client detects the flag and writes `ended` / `timeout` / `win`.


| Known termination | Meaning |
| --- | --- |
| `checkmate` | A king is checkmated. |
| `resignation` | A player resigned. |
| `agreement` | Draw by agreement: one player set `drawOffered`, the other accepted by setting `ended`. |
| `timeout` | A player ran out of time. |
| `stalemate` | The side to move has no legal moves and is not in check. |
| `insufficientMaterial` | Neither side can checkmate. |
| `threefoldRepetition` | The same position occurred three times. |
| `fivefoldRepetition` | The same position occurred five times. |
| `fiftyMoveRule` | Fifty moves by each side without a capture or pawn move. |
| `seventyFiveMoveRule` | Seventy-five moves by each side without a capture or pawn move. |

### [Reject](./lexicons/app/knightsky/reject.json)

`app.knightsky.reject` is a record with a TID key that requests a correction to a specific version of an opponent's game record. A rejection does not end the game or replace the last accepted state.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `subject` | `com.atproto.repo.strongRef` | Yes | The opponent's game record URI and the CID of the exact offending update, not just its latest version. |
| `reason` | Nonempty string | Yes | A reason code. The known values below are nonexhaustive; other nonempty strings are also valid. |
| `message` | String | No | Human-readable explanation, limited to 200 grapheme clusters and 2,000 UTF-8 bytes. Treat as untrusted plain text, not markup or instructions. |

| Known reason | Meaning |
| --- | --- |
| `wrongTurn` | The opponent moved out of turn. |
| `badPrev` | The move history does not extend the last accepted history by exactly one ply. |
| `illegalMove` | The appended move is illegal. |
| `badFEN` | The supplied FEN differs from the position computed from PGN. |
| `noDrawOffer` | The update accepts a draw by agreement that the rejecting player has not offered. |
| `badClock` | The clock or a timeout claim does not match the agreed time control and observed timing. |

There are probably more rejection reasons that need to be added. In particular, we need to handle false claims for various termination conditions like timeout, checkmate, etc. We'd need to be able to reject a player declaring victory prematurely, or something like that. 

## How a Game is Played

What follows is a description of the communication flow between clients.

1. Signed in player Alice wants to challenge Bob to a game of chess.
2. Alice types in Bob's handle in the frontend and clicks a button.
3. Alice's client takes the following actions:
   1. Resolves Bob's handle to his DID. Assuming it finds it...
   2. Creates a game record with an empty PGN and the starting FEN, Alice as the white player, Bob as the challenged player.
   3. Creates a URL that includes the AT URI for the new game record.
4. Alice sends this to Bob.
5. Bob opens the link and signs into the chess app with his atproto handle.
6. Bob's client...
   1. Parses the AT URI, which gives the challenger's DID + collection + rkey.
   2. Resolves the challenger's DID to a PDS endpoint.
   3. Gets Alice's game record from that PDS.
   4. Checks the `opponent` field in that record and matches it against Bob's DID. If they don't match, this challenge is for someone else.
   5. If it's a match, Bob writes his own `game` record, which strong refs the challenge and sets his color to be opposite Alice's and starts watching the challenger's repo.
7. Alice's client listens for `game` records from Bob's DID whose `challenge` points at her record.
8. Alice makes a move on the UI.
9. The client updates her `game` record by appending the move on the PGN notation and rewriting the FEN.
10. Bob's client detects the update with his listener.
11. If Alice updated her status to `ended`, the game is over. Bob's client checks her `termination` and `result`, then marks his own record `ended`.
12. Bob's client compares the PGN to his PGN.
    1. It checks whether it was Alice's turn. (fail -> wrongTurn)
    2. It checks whether exactly one new move was appended beyond the accepted state (fail -> badPrev)
    3. If the previous check passed, it checks the one new move that was added with the chess engine (fail -> illegalMove)
    4. It computes the resulting FEN from Alice's full PGN and matches it to Alice's FEN (fail -> badFEN)
13. Bob's client makes further checks on the rest of the `game` record
    1. It checks whether the clock calculations are correct if it's a timed game (fail -> badClock) 
    2. It checks whether the status of the game is still accurate, especially looking for premature termination conditions (fail -> noDrawOffer or something similar)
14. Bob makes a move on the UI.

If Alice's listener notices that Bob rejected her move while she's waiting for him to take his turn, she would ideally rectify the mistake by making another update to her game record.

- If her most recent move is an illegal move, she could just choose a different move
- If she miscomputed the FEN, she could try computing it again
- If she appended too much information to the PGN, she could fix those kinds of errors
- If Alice and Bob disagree on the history of the game up to that point, we sort of reach an unresolvable deadlock, especially if Bob keeps sending more reject records. At that point, it would be best to leave the game unfinished. We don't auto-end the game. We should only end games for one of the known terminations above, such as checkmate, resignation, a draw by agreement, or a timeout.

If Alice fixes her error and writes the fix to her repo, then Bob would take his turn and play would continue as normal.

### How a Game is Played

What follows is a description of the communication flow between clients. 

1. Signed in player Alice wants to challenge Bob to a game of chess.
2. Alice types in Bob's handle in the frontend and clicks a button.
3. Alice's client takes the following actions:
  1. Searches for Bob's DID using his handle. Assuming it finds it... 
  2. Creates a game record with an empty PGN and the starting FEN, Alice as the white player, Bob as the challenged player.
  3. Creates an url that includes the AT URI for the new game record.
4. Alice sends this to Bob
5. Bob opens the link and signs into the chess app with his atproto handle
6. Bob's client...
  1. parses the AT URI, which gives the challenger's DID + collection + rkey.
  2. resolves the challenger's DID to a PDS endpoint
  3. gets Alice's game record from that PDS
  4. Checks the `opponent` field in that record and matches it against Bob's DID. If they don't match, this challenge is for someone else.
  5. If it's a match, Bob writes his own `game` record, which strong refs the challenge and sets his color to be opposite Alice's and starts watching the challenger's repo. 
7. Alice's client listens for `game` records from Bob's DID whose `challenge` points at her record.
8. Alice makes a move on the UI.
9. The client updates her `game` record by appending the move on the PGN notation and rewriting the FEN. 
10. Bob's client detects the update with his filtered Jetstream listener.
11. If Alice updated her status to `resigned`, the game is over and Bob takes no further actions.
12. Bob's client compares the PGN to his PGN.
  1. It checks whether it was Alice's turn. (fail -> wrongTurn)
  2. It checks whether exactly one new move was appended beyond the accepted state (fail -> badPrev)
  3. If the previous check passed, it checks the one new move that was added with the chess engine (fail -> illegalMove)
  4. It computes the resulting FEN from Alice's full PGN and matches it to Alice's FEN  (fail -> badFEN)
13. Bob makes a move on the UI.

If Alice's Jetstream listener notices that Bob rejected her move while she's waiting for him to take his turn, she would ideally rectify the mistake by making another update to her game record.
- If her most recent move is an illegal move, she could just choose a different move
- If she miscomputed the FEN, she could try computing it again
- If she appended too much information to the PGN, she could fix those kinds of errors
- If Alice and Bob disagree on the history of the game up to that point, we sort of reach an unresolvable deadlock, especially if Bob keeps sending more reject records. At that point, it would be best to leave the game unfinished. We don't auto-end the game. We should only end games if there's a clear winner via checkmate, an agreed upon draw (currently planned), a timeout (currently planned), or one of the players forfeits.
If Alice fixes her error and writes the fix to her repo, then Bob would take his turn and play would continue as normal.

## Game Watcher

[watchGames.js](./watchGames.js) keeps every ongoing game of the signed-in player up to date while the tab is open. Call `watchGames({ myDid, onChange, onError })` once after sign in. It returns:

- `add(myRecordUri)`: watch a game created in this tab.
- `list()`: a snapshot of every game.
- `stop()`: call it on sign out.

It finds your games in your own repo, reads each opponent's side from their PDS, then follows one Jetstream v2 subscription filtered to your DID and your opponents' DIDs. Every change arrives through `onChange(gameId, { type, game, rejection? })`, where `type` is `added`, `myRecordUpdated`, `opponentUpdated` or `rejected`.

The module checks records against the lexicons but knows nothing about chess, so the UI validates moves with the engine. [pds.js](./pds.js) holds the public PDS reads it uses.

See the [spec](../../docs/specs/multi-game-listener.md) for the design and its trade-offs.

When a change is `opponentUpdated`, pass `game.myRecord` and `game.opponentRecord` to `respondToOpponent()` in [respond.js](./respond.js) (#116, #118). It checks their record with the engine and returns one decision: `move` (show it; `end` is set if it ended the game, `drawOffered` if they offered a draw with it), `drawOffered`, `end` (write `fields` with `updateGame()`), `reject` (call `reject(opponentRecord, reason, message)`) or `none` (nothing new, including a record still one move behind mine while they haven't replied). It writes nothing itself.

## Online Clock

[clock.js](./clock.js) works out timed games' clocks from the `clock` in both game records, which hold only each player's latest move (#64). White's clock starts with White's first move; after that, the player to move's clock runs from the opponent's `movedAt`. Checks allow `CLOCK_TOLERANCE_MS` (2000 ms) for device clocks and network delay. See [ADR 0016](../../docs/adr/0016-online-clock-from-latest-move.md).

| Function | What it does | Issue |
| --- | --- | --- |
| `clockState(myValue, theirValue, now)` | `{ white, black, running, flagged }`: milliseconds left, whose clock is ticking, and who has run out of time. `null` for an untimed game. Ignores `status`, so it can check a timeout claim. | #64, #178 |
| `nextClock(myValue, theirValue, now)` | The `clock` to pass to `postMove()`: my time left plus the increment, with `movedAt` set to `now`. | #64 |
| `clockError(before, after, myValue, now)` | Why the clock in the opponent's new move doesn't add up, or `null`. A non-null result is a reason to reject with `badClock`. | #64 |

## Friend Leaderboard

[leaderboard.js](./leaderboard.js) ranks the signed-in player and their Bluesky mutuals (people they follow who follow them back) by Elo, for the leaderboard view (#74). It runs entirely in the browser: no backend. See [ADR 0015](../../docs/adr/0015-friend-leaderboard.md) for the design and its trade-offs.

| Function | What it does | Issue |
| --- | --- | --- |
| `getFriendLeaderboard(myDid, options?)` | Returns `{ players, unreachable }`. Each player has `did`, `handle` (not for me), `displayName?`, `isMe`, `rating`, `wins`, `losses`, `draws`, `games` and `provisional` (under 5 games). Ranked by rating, then games, then DID. `unreachable` lists players whose repo couldn't be read. | #70 |
| `findMutuals(did, options?)` in [mutuals.js](./mutuals.js) | Mutuals from Bluesky's public AppView: up to `limit` (default 50), reading at most `maxPages` pages (default 10) of each list. | #70 |

A game only counts when both players' records agree on it: each names the other, the colors differ, the termination matches and the results are opposite. Ratings start at 1200 and replay confirmed games oldest first (K = 32). Only games between two players on the list count, so a second account that isn't my mutual can't be used to farm Elo. It's a "friend Elo", not a global rating. Each repo read is capped at 200 records. Only mutuals with at least one Knightsky game record are listed (I always am), so the board doesn't show every Bluesky mutual.

The Profile page shows it with `mountLeaderboard(did)` in [leaderboard.js](../app/knightsky/leaderboard.js) (#74): one row per player with rank, name, Elo (with a "?" while provisional) and W-L-D, my own row highlighted. It shows a message instead of the table when none of my mutuals have played or loading fails, and a note when some friends' repos couldn't be read.

## Game Watcher Tests

Run the tests with `npm test -- src/atproto/testing/watchGames.test.js src/atproto/testing/pds.test.js`.

The tests drive the real `@atcute/jetstream` client with a fake WebSocket and a fake `fetch` from [fakes.js](./testing/fakes.js). They cover:

- discovery at startup;
- live updates and acceptances;
- adding games, from this tab or another device;
- rejections, including ones that arrive before the version they reject;
- PDS reads racing the stream;
- reconnect, fallback and retry behavior.

## Auth Tests

[auth.test.js](./testing/auth.test.js) tests `getProfile` with a mocked `fetch`: a successful lookup (and the request URL), an HTTP error, and a network failure. The OAuth redirect flow needs a real browser and PDS, so it is checked by hand (see the browser checklist in the [Play screen spec](../../docs/specs/play-screen.md)).

## Lexicon Tests

Run the tests with `npm test -- src/atproto/testing/lexicons.test.js`

[lexicons.test.js](./testing/lexicons.test.js) uses Vitest to run 98 Lexicon tests (counting each `.each(...)` case separately). They fall into the following general categories:

- ensuring that the Lexicon schemas are valid and tolerant to future additional fields/unknown rejection codes.
- ensuring that the game records handle standard variants (like starting challenge with no challenge reference), and standard use cases (valid move update, challenge response, resignation, draw offer and agreement, known and future termination values, timed and untimed games, timeout)
- ensuring that the game records fail validation on missing required fields or string fields that are too long
- ensuring that the reject records handle standard known reason variants and optional message
- ensuring that the reject record message field bounds apply correctly
- ensuring that the strong reference fields in the two records (`game.challenge` and `reject.subject`) fail validation if the reference object is invalid (missing a URI/CID or those fields are malformed)

These tests exist to check record structure. They don't verify anything that has to do with chess rules. In fact, one test ensures that a record passes the validator even if the PGN or FEN is invalid. That's the engine's responsibility.
