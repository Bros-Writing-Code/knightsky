// @ts-check
// A fake AT Protocol server for the browser tests: one PDS that holds every player's records and
// accepts the signed-in player's writes, plus the Jetstream feed that tells each open page about
// every change. Tests read what the app wrote, and play the opponent by writing to the opponent's
// repo, which reaches the page through the feed like a real opponent's commit would.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

/** @typedef {import('@playwright/test').Page} Page */
/** @typedef {import('@playwright/test').Route} Route */
/** @typedef {import('@playwright/test').WebSocketRoute} WebSocketRoute */
/** @typedef {{ uri: string, cid: string, value: Record<string, any> }} StoredRecord */

/** Browsers refuse cross-origin replies without these, so every faked reply carries them. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

/** The base32 alphabets of CIDs (RFC 4648, lower case) and of record keys (sortable). */
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/**
 * Answers a request with JSON.
 *
 * @param {Route} route
 * @param {unknown} body
 * @param {number} [status]
 */
export function json(route, body, status = 200) {
  return route.fulfill({
    status,
    headers: CORS,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/**
 * A record version ID in the real CID format (CIDv1, dag-cbor, sha-256), so the app's checks of
 * the format pass. It hashes the JSON, not CBOR, so it differs from a real PDS's, which is fine:
 * the app only compares CIDs.
 *
 * @param {unknown} value
 */
function cidOf(value) {
  const digest = createHash('sha256').update(JSON.stringify(value)).digest();
  const bytes = Buffer.concat([Buffer.from([0x01, 0x71, 0x12, 0x20]), digest]);
  let bits = 0;
  let buffer = 0;
  let out = 'b';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits ? out + BASE32[(buffer << (5 - bits)) & 31] : out;
}

/**
 * A record as the server stores it, with its version ID.
 *
 * @param {string} uri
 * @param {Record<string, any>} value
 * @returns {StoredRecord}
 */
export function stored(uri, value) {
  return { uri, cid: cidOf({ uri, value }), value };
}

let lastMicros = 0n;

/** A new record key (TID) from the real time, always after the last one, as a PDS makes them. */
export function nextTid() {
  const now = BigInt(Date.now()) * 1000n;
  lastMicros = now > lastMicros ? now : lastMicros + 1n;
  let value = lastMicros << 10n;
  let tid = '';
  for (let i = 0; i < 13; i++) {
    tid = TID_ALPHABET[Number(value & 31n)] + tid;
    value >>= 5n;
  }
  return tid;
}

/**
 * The fake server. Every DID's document names the same PDS (see signedIn.js), so one server holds
 * every player's repo. Only `owner`, the signed-in player, can write through the page; tests write
 * for other players with write() and remove().
 */
export class FakeServer {
  /**
   * @param {string} owner the signed-in player's DID
   * @param {StoredRecord[]} [records] what the server holds before the page opens
   */
  constructor(owner, records = []) {
    this.owner = owner;
    /** @type {Map<string, StoredRecord>} */
    this.records = new Map(records.map((record) => [record.uri, record]));
    /** False to refuse every request, as if the server were down. */
    this.reachable = true;
    /** Every write the page made: the XRPC method and its JSON body, oldest first. */
    /** @type {{ method: string, body: any }[]} */
    this.writes = [];
    /** @type {Set<{ socket: WebSocketRoute, dids: string[] }>} */
    this.feeds = new Set();
    this.seq = 1;
  }

  /**
   * Answers the page's requests to the server and to Jetstream.
   *
   * @param {Page} page
   * @param {string} pds the server's URL
   */
  async attach(page, pds) {
    await page.route(`${pds}/xrpc/**`, (route) => this.answer(route));
    await page.routeWebSocket(/^wss:\/\/jetstream/, (socket) => {
      const feed = { socket, dids: new URL(socket.url()).searchParams.getAll('dids') };
      this.feeds.add(feed);
      socket.onClose(() => this.feeds.delete(feed));
    });
  }

  /**
   * The latest version of a record, or undefined if there is none.
   *
   * @param {string} uri
   */
  get(uri) {
    return this.records.get(uri);
  }

  /**
   * A player's records in one collection, newest first.
   *
   * @param {string} did
   * @param {string} [collection]
   */
  list(did, collection = 'app.knightsky.game') {
    const prefix = `at://${did}/${collection}/`;
    return [...this.records.values()]
      .filter((record) => record.uri.startsWith(prefix))
      .sort((a, b) => (a.uri < b.uri ? 1 : -1));
  }

  /**
   * Stores a record as another player would, and tells the open pages about it.
   *
   * @param {string} uri
   * @param {Record<string, any>} value
   * @returns {StoredRecord}
   */
  write(uri, value) {
    const operation = this.records.has(uri) ? 'update' : 'create';
    const record = stored(uri, value);
    this.records.set(uri, record);
    this.announce(operation, record);
    return record;
  }

  /**
   * Deletes a record as another player would, and tells the open pages.
   *
   * @param {string} uri
   */
  remove(uri) {
    const record = this.records.get(uri);
    if (record) {
      this.records.delete(uri);
      this.announce('delete', record);
    }
  }

  /**
   * Sends a Jetstream commit to every open page that follows the record's owner.
   *
   * @param {'create' | 'update' | 'delete'} operation
   * @param {StoredRecord} record
   */
  announce(operation, { uri, cid, value }) {
    const [did, collection, rkey] = uri.slice('at://'.length).split('/');
    const payload = {
      $type: 'network.bsky.jetstream.subscribeEvents#commit',
      did,
      seq: this.seq++,
      time: new Date().toISOString(),
      collection,
      rkey,
      rev: '3m2zzzzzzzz22',
      operation,
      ...(operation === 'delete' ? {} : { cid, record: value }),
    };
    const frame = JSON.stringify({ $type: 'message', payload });
    for (const { socket, dids } of this.feeds) {
      if (!dids.length || dids.includes(did)) {
        socket.send(frame);
      }
    }
  }

  /**
   * Answers one XRPC request as a real PDS would.
   *
   * @param {Route} route
   */
  answer(route) {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (!this.reachable) {
      return route.abort('connectionrefused');
    }
    const method = new URL(request.url()).pathname.replace('/xrpc/', '');
    if (request.method() === 'POST') {
      return this.answerWrite(route, method, request.postDataJSON());
    }
    return this.answerRead(route, method);
  }

  /**
   * @param {Route} route
   * @param {string} method
   */
  answerRead(route, method) {
    const params = new URL(route.request().url()).searchParams;
    const repo = params.get('repo') ?? '';
    const collection = params.get('collection') ?? '';
    if (method === 'com.atproto.repo.listRecords') {
      return json(route, { records: this.list(repo, collection) });
    }
    if (method === 'com.atproto.repo.getRecord') {
      const found = this.get(`at://${repo}/${collection}/${params.get('rkey')}`);
      return found ? json(route, found) : notFound(route);
    }
    if (method === 'com.atproto.repo.describeRepo') {
      return json(route, {
        did: repo,
        handle: 'ali.bsky.social',
        collections: ['app.knightsky.game'],
      });
    }
    return json(route, { error: 'InvalidRequest', message: `Not faked: ${method}` }, 400);
  }

  /**
   * Applies one write from the page: createRecord, putRecord or deleteRecord, with `swapRecord`
   * checked like a real PDS does.
   *
   * @param {Route} route
   * @param {string} method
   * @param {any} body
   */
  answerWrite(route, method, body) {
    if (body?.repo !== this.owner) {
      return json(route, { error: 'AuthRequired', message: 'Not your repo' }, 401);
    }
    this.writes.push({ method, body });
    const uri = `at://${body.repo}/${body.collection}/${body.rkey ?? nextTid()}`;
    const current = this.records.get(uri);
    const swapFailed = body.swapRecord !== undefined && body.swapRecord !== current?.cid;
    if (method === 'com.atproto.repo.createRecord' && current) {
      return json(route, { error: 'InvalidRequest', message: 'Record already exists' }, 400);
    }
    if (swapFailed) {
      return json(route, { error: 'InvalidSwap', message: 'Record was at another version' }, 400);
    }
    if (method === 'com.atproto.repo.deleteRecord') {
      this.remove(uri);
      return json(route, {});
    }
    if (method === 'com.atproto.repo.createRecord' || method === 'com.atproto.repo.putRecord') {
      const { cid } = this.write(uri, body.record);
      return json(route, { uri, cid });
    }
    return json(route, { error: 'InvalidRequest', message: `Not faked: ${method}` }, 400);
  }
}

/** @param {Route} route */
function notFound(route) {
  return json(route, { error: 'RecordNotFound', message: 'Could not locate record' }, 400);
}
