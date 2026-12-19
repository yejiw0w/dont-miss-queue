// Runs the relay's real Worker code (relay/src/index.js) under Node, with
// stand-ins for the two things Cloudflare provides: the `cloudflare:workers`
// module and the store behind each code. Used by the checks, and on its own:
//   node relay_local.mjs <relay folder> [port]
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      return {
        url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

/** Loads the Worker and gives back { fetch, stores, control }. */
export async function loadRelay(relayFolder) {
  const worker = await import(pathToFileURL(path.join(path.resolve(relayFolder), 'src', 'index.js')).href);
  const objects = new Map(); // name -> { instance, data, alarmAt }
  const control = { broken: false };

  function objectFor(name) {
    if (!objects.has(name)) {
      const entry = { data: new Map(), alarmAt: null, instance: null };
      const storage = {
        kv: {
          get: (key) => { if (control.broken) throw new Error('storage is down'); return entry.data.get(key); },
          put: (key, value) => { if (control.broken) throw new Error('storage is down'); entry.data.set(key, value); },
          delete: (key) => entry.data.delete(key),
        },
        setAlarm: async (time) => { entry.alarmAt = Number(time); },
        getAlarm: async () => entry.alarmAt,
        deleteAlarm: async () => { entry.alarmAt = null; },
        deleteAll: async () => { entry.data.clear(); entry.alarmAt = null; },
      };
      entry.instance = new worker.PartySkip({ storage }, {});
      objects.set(name, entry);
    }
    return objects.get(name);
  }

  /** Cloudflare runs alarm() when its time comes; here it runs just before the next call. */
  async function runDueAlarm(entry) {
    if (entry.alarmAt !== null && Date.now() >= entry.alarmAt) {
      entry.alarmAt = null;
      await entry.instance.alarm();
    }
  }

  const env = {
    SKIPS: {
      idFromName: (name) => ({ name }),
      get: ({ name }) => {
        const entry = objectFor(name);
        return {
          read: async () => { await runDueAlarm(entry); return entry.instance.read(); },
          mark: async () => { await runDueAlarm(entry); return entry.instance.mark(); },
        };
      },
    },
  };

  return {
    fetch: (request) => worker.default.fetch(request, env),
    stored: () => [...objects].filter(([, e]) => e.data.size).map(([name, e]) => ({ name, ...Object.fromEntries(e.data), alarmAt: e.alarmAt })),
    control,
  };
}

/** Serves the Worker over plain HTTP on this machine. */
export async function serveRelay(relayFolder, port = 0) {
  const relay = await loadRelay(relayFolder);
  const seen = []; // one line per request, for the checks to read
  const mode = { down: false, hang: false };
  const server = http.createServer(async (req, res) => {
    seen.push({ method: req.method, url: req.url, origin: req.headers.origin ?? null, referer: req.headers.referer ?? null, cookie: req.headers.cookie ?? null, at: Date.now() });
    if (mode.hang) return; // never answers
    if (mode.down) { res.writeHead(500); res.end('down'); return; }
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers });
    const reply = await relay.fetch(request);
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen, mode, relay,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const served = await serveRelay(process.argv[2], Number(process.argv[3] ?? 8787));
  console.log(`relay running at ${served.url}`);
}
