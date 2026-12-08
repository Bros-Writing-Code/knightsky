// @ts-check
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { OAUTH_SCOPE } from './src/atproto/scope.js';

// package.json is the only place the version lives; the page footer reads it from here.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

/** Replaces %APP_VERSION% in index.html, so the footer never needs a hand edit. */
function appVersion() {
  return {
    name: 'app-version',
    /** @param {string} html */
    transformIndexHtml: (html) => html.replaceAll('%APP_VERSION%', version),
  };
}

// SITE_URL is the deployed URL, set by CI from the SITE_URL repo variable. Only its path
// becomes Vite's base. Unset locally, so dev serves from '/'. A domain change needs no
// edit here; see docs/deployment.md.
const siteUrl = process.env.SITE_URL;

// ATProto OAuth identifies the app by the URL of this file. Local dev doesn't need it
// (auth.js uses the loopback client), so it's only emitted when SITE_URL is set.
function clientMetadata() {
  return {
    name: 'client-metadata',
    generateBundle() {
      if (!siteUrl) {
        return;
      }
      const base = new URL(siteUrl).href;
      // Without the trailing slash the client_id URL below would be wrong and login would break.
      if (!base.endsWith('/')) {
        throw new Error(`SITE_URL must end with "/" (got ${siteUrl})`);
      }
      const metadata = {
        client_id: `${base}client-metadata.json`,
        client_name: 'Knightsky',
        client_uri: base,
        redirect_uris: [base],
        scope: OAUTH_SCOPE,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'web',
        dpop_bound_access_tokens: true,
      };
      this.emitFile({
        type: 'asset',
        fileName: 'client-metadata.json',
        source: JSON.stringify(metadata, null, 2),
      });
    },
  };
}

export default defineConfig({
  plugins: [appVersion(), clientMetadata()],
  root: 'src/app',
  base: siteUrl ? new URL(siteUrl).pathname : '/',
  // Serve the Stockfish files straight from src/bot/assets/ at /stockfish/...
  // so they aren't duplicated. The path is relative to root.
  publicDir: '../bot/assets',
  // OAuth's local sign-in redirects to 127.0.0.1, but "localhost" may only bind to IPv6 (::1).
  server: { host: '127.0.0.1' },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./src/app/index.html', import.meta.url)),
        // Forwards old links to the retired Home page; see home.html.
        home: fileURLToPath(new URL('./src/app/home.html', import.meta.url)),
        play: fileURLToPath(new URL('./src/app/play.html', import.meta.url)),
        myGames: fileURLToPath(new URL('./src/app/knightsky/my-games.html', import.meta.url)),
        demo: fileURLToPath(new URL('./src/app/chessground-demo/index.html', import.meta.url)),
        profile: fileURLToPath(new URL('./src/app/knightsky/profile.html', import.meta.url)),
      },
    },
    // Fixed output folder, so the deploy job never cares which app is built.
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true, // needed because outDir is outside root
  },
});
