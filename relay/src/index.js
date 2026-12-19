// The party relay for Don't Miss Queue: the one thing the extension talks to
// besides FACEIT. It passes a single fact between the members of a party who
// have the extension, "someone pressed Skip this match", and nothing else.
//
// It runs on Cloudflare Workers. The whole service is two requests:
//
//   POST /v1/skip/<code>   someone pressed Skip      -> { "skippedAt": 1766000000000 }
//   GET  /v1/skip/<code>   has anyone pressed Skip?  -> { "skippedAt": 1766000000000 }
//                                                    or { "skippedAt": null }
//
// <code> is 64 letters and digits that the extension works out from the match
// and the party. It can't be turned back into either, so the relay never
// learns who anyone is or which match they are in. It keeps the time of the
// press for 15 minutes and then forgets it. No names, no accounts, no logs.

import { DurableObject } from 'cloudflare:workers';

const KEEP_FOR_MS = 15 * 60 * 1000;
const SKIP_ADDRESS = /^\/v1\/skip\/([0-9a-f]{64})$/;

// The extension's background script calls from its own address, which is
// different in every browser, so any caller is allowed to read the answer.
const ANY_CALLER = { 'access-control-allow-origin': '*' };

function answer(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...ANY_CALLER, 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...ANY_CALLER, 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '86400' },
      });
    }

    const found = new URL(request.url).pathname.match(SKIP_ADDRESS);
    if (!found) return answer(404, { error: 'not found' });
    if (request.method !== 'GET' && request.method !== 'POST') {
      return answer(405, { error: 'GET or POST only' });
    }

    // Each code gets its own small store, kept near whoever used it first.
    const skip = env.SKIPS.get(env.SKIPS.idFromName(found[1]));
    try {
      const skippedAt = request.method === 'POST' ? await skip.mark() : await skip.read();
      return answer(200, { skippedAt });
    } catch {
      // Over the free plan's daily allowance, or a fault at Cloudflare. The
      // extension treats any failure as "no answer" and carries on without.
      return answer(503, { error: 'unavailable' });
    }
  },
};

/** What is remembered for one code: when Skip was last pressed, if it was. */
export class PartySkip extends DurableObject {
  read() {
    return this.ctx.storage.kv.get('skippedAt') ?? null;
  }

  async mark() {
    // Always later than the press before it, even within one millisecond, so
    // the extension can tell a new press from one it has already seen.
    const before = this.ctx.storage.kv.get('skippedAt') ?? 0;
    const skippedAt = Math.max(Date.now(), before + 1);
    this.ctx.storage.kv.put('skippedAt', skippedAt);
    await this.ctx.storage.setAlarm(Date.now() + KEEP_FOR_MS);
    return skippedAt;
  }

  /** Runs 15 minutes after the last press and forgets it. */
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
