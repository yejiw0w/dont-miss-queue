// Checks a deployed relay over the network, with throwaway codes that stand for nothing.
// Usage: node relay_live_check.mjs <relay address>
import { randomBytes } from 'node:crypto';
const base = process.argv[2].replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}
const call = async (method, pathname, headers = {}) => {
  const started = Date.now();
  const reply = await fetch(base + pathname, { method, headers });
  const text = await reply.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: reply.status, body, headers: reply.headers, ms: Date.now() - started };
};
const A = randomBytes(32).toString('hex'), B = randomBytes(32).toString('hex');

// A brand-new address can take a little while to answer.
let first = null;
for (let tries = 1; tries <= 12 && !first; tries += 1) {
  try { const r = await call('GET', `/v1/skip/${A}`); if (r.status === 200) first = r; else console.log(`     not ready yet (answered ${r.status}), try ${tries}`); }
  catch (error) { console.log(`     not reachable yet (${error.cause?.code ?? error.message}), try ${tries}`); }
  if (!first) await sleep(10000);
}
if (!first) { console.log('\nthe relay never answered'); process.exit(1); }

expect('nothing pressed yet', JSON.stringify(first.body), '{"skippedAt":null}');
expect('any caller may read the answer', first.headers.get('access-control-allow-origin'), '*');
expect('answers are not cached, and are JSON', `${first.headers.get('cache-control')} ${first.headers.get('content-type')}`, 'no-store application/json');
const asExtension = await call('GET', `/v1/skip/${A}`, { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' });
expect('a call that says it comes from an extension is answered the same', `${asExtension.status} ${asExtension.headers.get('access-control-allow-origin')}`, '200 *');

const before = Date.now();
const pressed = await call('POST', `/v1/skip/${A}`);
expect('a press is answered with a time', pressed.status === 200 && Number.isInteger(pressed.body?.skippedAt), true);
expect('…which is the time now, by Cloudflare’s clock', Math.abs(pressed.body.skippedAt - before) < 15000, true);
expect('then asking gives that time', (await call('GET', `/v1/skip/${A}`)).body.skippedAt, pressed.body.skippedAt);
expect('another code knows nothing about it', (await call('GET', `/v1/skip/${B}`)).body.skippedAt, null);
const again = await call('POST', `/v1/skip/${A}`);
expect('a second press is later than the first', again.body.skippedAt > pressed.body.skippedAt, true);
expect('…and is what asking now gives', (await call('GET', `/v1/skip/${A}`)).body.skippedAt, again.body.skippedAt);

for (const [what, pathname] of [['a code that is too short', `/v1/skip/${A.slice(1)}`], ['a code with capitals', `/v1/skip/${A.toUpperCase()}`], ['something after the code', `/v1/skip/${A}/more`], ['the front page', '/']]) {
  const r = await call('GET', pathname);
  expect(`${what}: not found`, `${r.status} ${r.headers.get('access-control-allow-origin')}`, '404 *');
}
expect('PUT is refused', (await call('PUT', `/v1/skip/${A}`)).status, 405);
expect('DELETE is refused', (await call('DELETE', `/v1/skip/${A}`)).status, 405);
const asked = await call('OPTIONS', `/v1/skip/${A}`);
expect('a browser asking permission first gets it', `${asked.status} ${asked.headers.get('access-control-allow-origin')} ${asked.headers.get('access-control-allow-methods')}`, '204 * GET, POST');

const times = [];
for (let i = 0; i < 8; i += 1) times.push((await call('GET', `/v1/skip/${A}`)).ms);
console.log(`     eight questions in a row took ${times.join(', ')} ms from this computer`);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
