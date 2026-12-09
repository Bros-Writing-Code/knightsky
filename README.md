<p align="center">
  <img src="assets/knightsky-logo.png" alt="KnightSky — Bros-Writing-Code" width="900">
</p>

## Overview

KnightSky is a decentralized chess application built on the AT Protocol. It pairs familiar chess gameplay with decentralized identity and data ownership. Try the live demo at [knightsky.app](https://knightsky.app/).

The project brings together a browser-based chess interface, a pure chess engine, and AT Protocol integration. The UI provides an interactive Chessground board, clocks, legal-move feedback, and local play against a Stockfish bot. The engine validates moves and implements core chess rules, while the AT Protocol layer provides OAuth sign-in and defines the Lexicon schemas for decentralized game data. Automated CI checks test (unit and browser), lint, format, type-check, build, and deploy the application.

## Quick Start

Requires Node.js 24 or newer and npm.

```sh
npm install            # Install dependencies
npm test               # Run the unit tests
npm run test:e2e       # Run the browser tests (first run: npx playwright install chromium)
npm run build          # Create a production build
npm run dev            # Start the local development server
```

Vite prints the local URL when the server is ready (normally `http://127.0.0.1:5173/`).

If the page won't load, run `npm run dev -- --host 127.0.0.1` and open `http://127.0.0.1:5173/`.

## Repository Map

| Directory | Contents |
| --- | --- |
| `src/engine/` | Pure chess rules, game-state operations, move generation, and the public engine API. |
| `src/app/` | Browser UI, including the Chessground demo, game adapter, and clock. |
| `src/atproto/` | AT Protocol OAuth integration and Lexicon definitions for game data. |
| `src/bot/` | Browser-hosted Stockfish opponent adapter and its bundled engine assets. |
| `e2e/` | Playwright browser tests for the demo, and helpers for clicking the board. |
| `docs/adr/` | Architecture Decision Records explaining key technical choices. |
| `docs/specs/` | Feature specifications and acceptance details. |

## Documentation

- [Requirements](docs/requirements.md)
- [Ubiquitous Language](docs/ubiquitous_language.md)
- [Architecture Decision Records](docs/adr/)
- [Engine Public API](src/engine/README.md)
- [AT Protocol Integration](src/atproto/README.md)
- [Chessground Demo Specification](docs/specs/chessground-demo.md)
- [Play Screen Specification](docs/specs/play-screen.md)
- [Quality-of-life features: from playtesting to tested code](docs/qol-process.md)

## Team

Adarsh Shetkar (Project Leader), Ali Mohammadiasl, Congke Chen, Edward Loeber, James Keys (Project Leader), Keanu Jahncke, Kenneth Song, Russel Sofia, and Welo Gosline-Niheu.

## License

This project is licensed under the GNU General Public License v3.0 or later. See [LICENSE](LICENSE).

It includes third-party code under these licenses:

- [Chessground](https://github.com/lichess-org/chessground): GPL-3.0-or-later
- [Stockfish.js](https://github.com/nmrugg/stockfish.js): GPL-3.0, bundled in `src/bot/assets/stockfish/`
- [chess.js](https://github.com/jhlywa/chess.js): BSD-2-Clause
