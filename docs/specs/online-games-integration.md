# Online games integration guide

Read this before working on online play. It shows how the pieces call each other and what each write must return, so new code fits the store from #62 without rework.

Background: [ADR 0001](../adr/0001-move-record-format.md) (record format), [ADR 0008](../adr/0008-multi-game-listener.md) (listener), [ADR 0010](../adr/0010-online-games-store.md) (store).

## How the pieces fit

```
 main.js (UI)  ──move/add/list/get──▶  onlineGames.js (store)  ──judge──▶  respond.js ──▶ engine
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
| `src/atproto/respond.js` | Whether an opponent record is acceptable, and what to do about it | Network, state |
| `src/app/online/onlineGames.js` | Each game's agreed position, my latest record | DOM |
| `src/app/knightsky/onlinePage.js`, `onlineList.js` | DOM, board | Records |

## Rules that hold everywhere

1. **Every write except `cancelInvite` (a delete) resolves the new record, `{ uri, cid, value }`**, where `value` is exactly what was written (including `$type`). The store keeps it as my latest record and passes it to the next write. Never return only `{ uri, cid }`.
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
await online.offerDraw(gameId);    // same result; while the game is going on
await online.acceptDraw(gameId);   // same result; while the opponent's offer stands
await online.cancelInvite(gameId); // same result; while canCancel
online.add(myRecordUri);     // after createInvite / acceptInvite
online.stop();               // on sign-out
```

`onChange(gameId, kind)`: `kind` is `'moved'` when the opponent made a move that passed the referee, otherwise `'updated'`. Read the new state with `get(gameId)`; it is `undefined` once my invite was cancelled, here or in another tab.

`onError(gameId | null, error)`: `null` means the stream as a whole, for example `NetworkError`.

The `OnlineGame` view:

| Field | Meaning |
| :--- | :--- |
| `gameId`, `opponentDid`, `myColor` | Identity. `myColor` is `'white'` or `'black'`. |
| `pgn` | Agreed history, including a move still being written. Use it for the board and the move list (#71). |
| `phase` | `waiting` (not accepted yet), `myTurn`, `theirTurn`, `sending`, `ended` |
| `outcome` | `{ termination, result }` from my side when ended, else `null` |
| `drawOffered` | The opponent's draw offer stands (`drawState` is `theyOffered`); moving declines it. |
| `canResign` | My turn or theirs, and no resign being written. |
| `canCancel` | My own invite, not accepted yet, and no cancel being written. |
| `rejection` | `{ reason, message? }`: the opponent rejected my current move. The board has already rolled back. |
| `refused` | The reject reason I sent about the opponent's latest record, if any |
| `error` | CodedError of my last failed move write |

## Building on the store

The writers are done: `createInvite`, `cancelInvite`, `acceptInvite`, `updateGame`, `reject`, `postMove`, `offerDraw`, `acceptDraw` and `resign` in `src/atproto/records.js` (see its [README](../../src/atproto/README.md#writing-records)). `respondToOpponent()` in `src/atproto/respond.js` is the only referee.

- **Invites (#68, #115, #181):** after `createInvite` or `acceptInvite`, call `online.add(uri)` with my new record's URI. The game appears with `phase: 'waiting'` until the opponent accepts. The challenge modal reuses `TIME_CONTROLS` from the bot page (default 10+0). It passes the chosen initial time and increment in milliseconds to `sendInvite`; No clock omits `clock`. The acceptance page shows these terms before accepting, and the writer copies them with the full initial time remaining. Records without `clock` stay untimed.
- **Cancelling an invite (#225):** `online.cancelInvite()` deletes my record and drops the game; `get(gameId).canCancel` says when to show the button. The writer first reads the opponent's repo and fails with `AlreadyAccepted` if they have accepted.
- **Draws (#116):** `online.offerDraw()` and `online.acceptDraw()`; `get(gameId).drawOffered` says when to show "Accept draw". The Play screen's online games (`src/app/knightsky/onlinePage.js`) use one button for both: Offer draw, Draw offered while mine stands (the opponent's next move ends it), and Accept draw when theirs stands.
- **Game end (#118):** when the opponent's record ends the game, the store writes the end to my record too.
- **Resign (#117):** `online.resign()`; `get(gameId).canResign` says when to enable Resign.
- **Clocks (#64, #65):** `online.clock(gameId)` gives `{ white, black, running, flagged }` (null when untimed), from `clockState()` in `src/atproto/clock.js` (ADR 0016). `move()` writes my clock with each move, and an opponent move whose clock doesn't add up is rejected with `badClock`. When a side runs out of time, `claimTimeout(gameId)` ends the game on time (#178): the Play page calls it for every timed game in play once `clock()` reports `flagged`. It writes `termination: 'timeout'` as a win if the opponent ran out, or a loss if I did. `respondToOpponent()` checks an opponent's win on time against the clocks and rejects a false or too-early claim (or any timeout in an untimed game) with `badClock`. While the opponent rejects my latest move, the clocks, my next move and the referee all use my record as agreed: the agreed game, with my clock worked back to before that move (`clockBeforeMove()`), so my clock runs again and theirs doesn't. While my move is saved, `clock()` already shows the time it carries. Once a game ends on time, the side that ran out shows 0:00. A conceded loss on time needs no clock check. My own moves and premoves stop as soon as my clock reads 0:00: the 2 s tolerance is for the opponent's claim, not extra time to move, as a move made in it could cross their claim.
- **Game lists:** read `online.list()` / `online.get()` and `onChange`.

## Testing

- The store is tested with a fake `watch` and a fake writer: [onlineGames.test.js](../../src/app/online/testing/onlineGames.test.js). Extend those fakes for new store methods.
- The fake writer shows the exact shape a real writer must resolve.
- Run tests with Node 24 (`nvm use`); some tests fail on Node 20.

## Known limitations

- A page reload can send a second reject for the same bad version.
- If the opponent accepts an invite between the check and the delete of `cancelInvite`, they keep a game with no opponent record.
- If the opponent's server can't be reached, cancelling an invite fails with the reason and can be tried again.
- If the inviter's server can't be reached when Accept is clicked, the invite page can't tell that the invite was cancelled and accepts it anyway. Otherwise a game already accepted couldn't be opened.

## Invite time control implementation (#181)

Use the existing invite writer, acceptance page and online clock (ADR 0016). Replace the
challenge modal's separate presets and custom inputs with the bot page's seven shared choices.
Keep `sendInvite(opponentDid, color, clock?)` unchanged for My games and Rematch callers.
Capture the confirmation label at submission so it describes the record actually sent.

Verify every preset's millisecond conversion and record initialization, acceptance terms,
both players' move increments, and untimed compatibility. The modal uses a labelled native
select for keyboard and screen-reader access; no new dependency or clock timer is needed.
Manually check with two accounts: send 3+2, inspect its terms before accepting, play moves
on both sides, reload, then repeat with No clock. The My games list connection (#235) and
Rematch (#241) are separate work; their interfaces remain unchanged.
