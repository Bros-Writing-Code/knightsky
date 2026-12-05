import { createRequire } from 'node:module';

/**
 * Runs the real Stockfish WASM build in Node, through the npm package. Test-only: the browser
 * uses a Web Worker instead (see stockfish.js).
 *
 * @returns {{ send: (command: string) => void, listen: (callback: (line: string) => void) => void, terminate: () => void }}
 */
export function nodeTransport() {
  const require = createRequire(import.meta.url);
  const init = require('stockfish');
  /** @type {(line: string) => void} */
  let onLine = () => {};
  const engine = init('lite-single', (/** @type {string} */ line) => onLine(line));
  return {
    send: (command) => engine.processCommand(command),
    listen: (callback) => {
      onLine = callback;
    },
    terminate: () => engine.terminate(),
  };
}
