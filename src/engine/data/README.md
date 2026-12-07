# Engine data

`openings.json` is generated; don't edit it by hand. It comes from the lichess opening list, [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), released under CC0-1.0 (public domain). To rebuild it:

```
git clone --depth 1 https://github.com/lichess-org/chess-openings /tmp/chess-openings
node scripts/build-openings.js /tmp/chess-openings
```

Each position (piece placement, side to move and castling rights) maps to `[eco, name]`. When two lines reach the same position, the shorter one's name is kept. `maxPlies` is the longest line, so `detectOpening()` can stop looking after it.
