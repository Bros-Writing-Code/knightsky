# Online games integration guide

Read this before working on online play. It shows how the pieces call each other and what each write must return, so new code fits the store from #62 without rework.

Background: [ADR 0001](../adr/0001-move-record-format.md) (record format), [ADR 0008](../adr/0008-multi-game-listener.md) (listener), [ADR 0010](../adr/0010-online-games-store.md) (referee and store).

## How the pieces fit

```
 main.js (UI)  ──move/add/list/get──▶  onlineGames.js (store)  ──judge──▶  referee.js ──▶ engine
      ▲                                   │          ▲
      └──── onChange(gameId, kind) ───────┘          │ onChange(gameId, { type, game, rejection })
                                          ▼          │
                                records.js (writer)  watchGames.js (listener, Jetstream + PDS reads)
                                          │                     ▲
                                          └──── my repo (PDS) ──┘  ◀── opponent's repo
```

| Module | Knows | Does not know |
| :--- | :--- | :--- |
| `src/engine/` | Chess rules, PGN, FEN | Records, network |
| `src/atproto/watchGames.js` | Records, Jetstream, the lexicon | Chess |
| `src/atproto/records.js` | How to write my records | Whose turn it is, legality |
| `src/app/online/referee.js` | Whether an opponent record is acceptable | Network, state |
| `src/app/online/onlineGames.js` | Each game's agreed position, my latest record | DOM |
| `src/app/chessground-demo/main.js` | DOM, board | Records |

## Rules that hold everywhere

1. **Every write resolves the new record, `{ uri, cid, value }`**, where `value` is exactly what was written (including `$type`). The store keeps it as my latest record and passes it to the next write. Never return only `{ uri, cid }`.
2. **Don't treat the listener's `myRecord` as the latest.** It lags my own writes until Jetstream echoes them. Use the store.
3. **Every write fails with a CodedError** made with `codedError` from `src/atproto/pds.js`:
   - `NetworkError`;
   - `RateLimited` (with `resetAt` in ms);
   - `HttpError` (with `status`);
   - `InvalidRecord`: the value does not match the lexicon, or is `ended` without `termination` and `result`; nothing is written;
   - `StaleRecord`: `myRecord.cid` is no longer the latest; nothing is written.
4. **A client only writes its own repo.** It never changes the opponent's record; it rejects it.
5. **Opponent text is untrusted.** Show handles, rejection messages and so on only with `textContent`.
6. **After creating or accepting a game, call `online.add(uri)`** with the URI of *my* new record, so the listener watches it.
7. **The game ID** is the invitation's URI, for both players.

## Store API (`src/app/online/onlineGames.js`, done)

`main.js` creates it on sign-in as the module variable `online`:

```js
online = createOnlineGames({ myDid, writer: createRecordWriter(session), onChange, onError });
online.list();               // OnlineGame[]: every game this session, including ended ones
online.get(gameId);          // OnlineGame | undefined
await online.move(gameId, 'e2e4'); // { ok: true } | { ok: false, error: string }
await online.resign(gameId); // { ok: true } | { ok: false, error: string, code?: string }
online.add(myRecordUri);     // after createInvite / acceptInvite
online.stop();               // on sign-out
```

`onChange(gameId, kind)`: `kind` is `'moved'` when the opponent made a move that passed the referee, otherwise `'updated'`. Read the new state with `get(gameId)`.

`onError(gameId | null, error)`: `null` means the stream as a whole, for example `NetworkError`.

The `OnlineGame` view:

| Field | Meaning |
| :--- | :--- |
| `gameId`, `opponentDid`, `myColor` | Identity. `myColor` is `'white'` or `'black'`. |
| `pgn` | Agreed history, including a move still being written. Use it for the board and the move list (#71). |
| `phase` | `waiting` (not accepted yet), `myTurn`, `theirTurn`, `sending`, `ended` |
| `outcome` | `{ termination, result }` from my side when ended, else `null` |
| `drawOffered` | The opponent's record is `drawOffered`. |
| `canResign` | My turn or theirs, no rejection of my current move, and no resign being written. |
| `rejection` | `{ reason, message? }`: the opponent rejected my current move. The board has already rolled back. |
| `refused` | The reject reason I sent about the opponent's latest record, if any |
| `error` | CodedError of my last failed move write |

## What each issue needs to deliver

### #73 `updateGame` and `reject` (`src/atproto/records.js`)

- `updateGame(myRecord, changes)`:
  - Write `{ ...myRecord.value, ...changes }` with `com.atproto.repo.putRecord`, passing `swapRecord: myRecord.cid`.
  - Map the PDS's swap failure (`InvalidSwap`) to `StaleRecord`.
  - Before writing, check the value against the game lexicon, and check that `ended` comes with `termination` and `result`; otherwise fail with `InvalidRecord`.
  - Resolve `{ uri: myRecord.uri, cid: <new cid>, value }`.
- `reject(opponentRecord, reason, message?)`:
  - Create an `app.knightsky.reject` record `{ $type, subject: { uri, cid }, reason, message? }`.
  - Resolve `{ uri, cid, value }`. The store already cuts `message` to 200 characters.
- Use the OAuth `session` passed to `createRecordWriter(session)`, for example through its `fetchHandler`.
- Already done on top of these: `postMove`, `offerDraw`, `acceptDraw`, `resign`.
- Known reasons: `wrongTurn`, `badPrev`, `illegalMove`, `badFEN`, `noDrawOffer`, `badClock`, `badTermination`.

### #63 `createInvite` (`records.js`) and #68 invite UI

- `createInvite({ opponent, color, clock? })` creates `app.knightsky.game` with:
  - `{ $type, opponent, color, pgn: '', fen: START_FEN, status: 'active' }`;
  - in a timed game, also `clock: { initialMs, incrementMs, remainingMs: initialMs }`, with no `movedAt`.
- It resolves `{ uri, cid, value, link: inviteLink(uri) }`.
- The UI (#68) then calls `online.add(uri)`. The game appears with `phase: 'waiting'`.

### #114 `acceptInvite` (`records.js`) and #115 accept UI

- `acceptInvite(invitation)`:
  - First check that `invitation.value.opponent === session.sub` and that the invitation is not `ended`; fail with `InvalidRecord` otherwise.
  - Create a game record with:
    - `opponent`: the challenger's DID (from `invitation.uri`);
    - `color`: the opposite of the invitation's;
    - `challenge: { uri: invitation.uri, cid: invitation.cid }`;
    - `pgn: ''`, `fen: START_FEN`, `status: 'active'`;
    - in a timed game, the invitation's `initialMs` and `incrementMs`, with `remainingMs = initialMs`.
  - Resolve `{ uri, cid, value }`.
- The UI (#115) reads the invitation with `createPdsReader().getRecord(parseInviteLink(location.href))`, then calls `acceptInvite`, then `online.add(uri)`.

### Other online features

Draws, resign, game end, clocks and game lists build on the store: add a store method that calls the writer and keeps the returned record as `entry.mine` (see `move()`), and read games through `online.list()` / `online.get()` and `onChange`.

## Testing

- The store is tested with a fake `watch` and a fake writer: [onlineGames.test.js](../../src/app/online/testing/onlineGames.test.js). Extend those fakes for new store methods.
- The fake writer shows the exact shape a real writer must resolve.
- Run tests with Node 24 (`nvm use`); some tests fail on Node 20.

## Known limitations

- A page reload can send a second reject for the same bad version.
- An unparsable PGN and an illegal last move are both rejected as `illegalMove`.
- Resign is refused while the opponent rejects my current move.
