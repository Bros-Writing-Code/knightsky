# ADR 0012: Write invites with granular scopes and give each invitation one acceptance key

- **Status:** Proposed
- **Date:** 2026-12-02
- **Deciders:** ATProto team
- **Related:** #63, #114, ADR 0007, ADR 0008, [src/atproto/README.md](../../src/atproto/README.md)

## Terminology

| Term | Meaning |
| :--- | :--- |
| Scope | What the player's PDS lets the app do with their account, shown on the sign-in consent screen. |
| TID | The record key format our game records use: a microsecond timestamp plus a 10-bit clock ID, written as 13 sortable characters. |
| Acceptance | The accepter's game record. Its `challenge` points at the challenger's invitation. |

## Context

`createInvite` (#63) and `acceptInvite` (#114) are the first features that write records. ADR 0007 requested only the `atproto` scope, which cannot write, and said we would widen it then.

If a player accepts the same invitation twice (double click, two tabs, reopening the invite link), they end up with two acceptances. The challenger's `watchGames` follows the oldest one, but the accepter's own `watchGames` can pick the newest after a reload, so their moves go to a record the challenger doesn't watch and the game hangs. Both acceptances have identical content (and CID) until the accepter moves, so readers can't easily tell them apart.

## Decision

- Request `atproto repo:app.knightsky.game repo:app.knightsky.reject`, set in `src/atproto/scope.js` for both the deployed client metadata and the local loopback client. This replaces ADR 0007's "only `atproto`".
- `initAuth` signs out a session that lacks that scope and throws `ScopeNotGranted`, so players from before the change sign in again instead of having every write refused.
- Check every record against our lexicons before writing it. The PDS doesn't know our lexicons, so it won't.
- Write each acceptance at a record key every client derives the same way: the invitation's timestamp plus one microsecond, with a clock ID from a hash (FNV-1a) of the challenger's DID. A second acceptance of the same invitation, from any tab or device, hits the same key. The PDS refuses it (500, nothing overwritten), and `acceptInvite` reads and returns the existing acceptance instead.
- `acceptInvite` looks for the player's acceptance first, so reopening an invite link returns their game even after it has started or ended.

Both decisions were tested by hand on bsky.social on 2026-12-02 with two accounts: the consent screen listed only the two collections with create, update and delete, and creating, reading and deleting records worked; accepting once, accepting again, and two simultaneous accepts all ended with one acceptance at the expected key, which the challenger's `watchGames` reported. The steps are in [Testing Invites by Hand](../../src/atproto/README.md#testing-invites-by-hand).

## Consequences

**Positive**

- Players grant write access to Knightsky's two record types only, not their whole account.
- A player can never have two acceptances of one invitation, even from two devices at the same instant. No code in `watchGames` or the online games store has to change.
- The acceptance key always sorts after the invitation's, as `watchGames` requires, whatever the two PDS clocks say.
- Accepting costs one read and one write; working out the key takes about a microsecond.

**Negative**

- `initAuth` compares granted scopes word for word. A PDS that reports an equivalent scope spelled differently (for example `repo?collection=…`, explicit `?action=` parameters, or an expanded `include:` set) would make every sign-in end in `ScopeNotGranted`. bsky.social returns the scope unchanged. The fix would be to parse scopes as the permission spec describes.
- Anyone can block one acceptance on purpose: copy an invitation's record key into their own invitation and find a DID whose hash matches, which is cheap. The victim has to accept the copy first, and then gets an error for the real one. We accept this; reliability matters more than anti-cheat for now.
- The acceptance key carries the invitation's time, not the time of acceptance.
- For a game that has ended, `acceptInvite` returns the ended acceptance, but `watchGames` won't add an ended game, so the accept screen (#115) must show it as over.
- Adding a scope later means every player consents again.
- `records.js` builds its own lexicon set, as `watchGames.js` does.

## Alternatives considered

- **`atproto transition:generic`:** works on every PDS, but grants write access to the whole account (posts, follows, profile). Dropped once the granular scope passed the manual test.
- **List the player's records before accepting:** one listing per accept, and two accepts at the same instant can both find nothing and both write.
- **Make readers prefer the oldest acceptance:** needs changes in `watchGames` and the online games store, and both ignore a switch between records with the same CID.
- **The acceptance that receives the accepter's first move is the game:** robust, but when the challenger is White the store needs an acceptance before that move, and it adds state to `watchGames`. A possible reader-side improvement later.
