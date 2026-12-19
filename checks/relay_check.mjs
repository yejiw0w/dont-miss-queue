// Checks the relay's Worker code: node relay_check.mjs <relay folder>
import { loadRelay } from './relay_local.mjs';

const relay = await loadRelay(process.argv[2]);
let failed = 0;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}
const A = 'a'.repeat(64), B = '0123456789abcdef'.repeat(4);
const call = async (method, pathname) => {
  const reply = await relay.fetch(new Request(`https://relay.example${pathname}`, { method }));
  const text = await reply.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: reply.status, body, text, headers: reply.headers };
};

// The clock is ours, so "15 minutes later" can be checked.
const realNow = Date.now;
let now = 1_766_000_000_000;
Date.now = () => now;

let r = await call('GET', `/v1/skip/${A}`);
expect('nothing pressed yet', `${r.status} ${JSON.stringify(r.body)}`, '200 {"skippedAt":null}');
expect('any caller may read the answer', r.headers.get('access-control-allow-origin'), '*');
expect('answers are not cached', r.headers.get('cache-control'), 'no-store');
expect('answers are JSON', r.headers.get('content-type'), 'application/json');
expect('asking stores nothing', relay.stored().length, 0);

r = await call('POST', `/v1/skip/${A}`);
expect('a press is answered with its time', `${r.status} ${JSON.stringify(r.body)}`, `200 {"skippedAt":${now}}`);
expect('…and any caller may read that too', r.headers.get('access-control-allow-origin'), '*');
const first = r.body.skippedAt;
r = await call('GET', `/v1/skip/${A}`);
expect('then everyone asking gets that time', r.body.skippedAt, first);
r = await call('GET', `/v1/skip/${B}`);
expect('another code knows nothing about it', r.body.skippedAt, null);

r = await call('POST', `/v1/skip/${A}`);
expect('a second press in the same millisecond is still later', r.body.skippedAt, first + 1);
now += 5000;
r = await call('POST', `/v1/skip/${A}`);
expect('a later press has the later time', r.body.skippedAt, now);
expect('only the time is stored, and when to forget it', JSON.stringify(relay.stored()), JSON.stringify([{ name: A, skippedAt: now, alarmAt: now + 15 * 60 * 1000 }]));

now += 15 * 60 * 1000 - 1;
expect('still known just under 15 minutes after the last press', (await call('GET', `/v1/skip/${A}`)).body.skippedAt, now - (15 * 60 * 1000 - 1));
now += 1;
expect('forgotten at 15 minutes', (await call('GET', `/v1/skip/${A}`)).body.skippedAt, null);
expect('…and nothing is left stored', relay.stored().length, 0);

for (const [what, pathname] of [
  ['a code that is too short', `/v1/skip/${'a'.repeat(63)}`],
  ['a code that is too long', `/v1/skip/${'a'.repeat(65)}`],
  ['a code with capitals', `/v1/skip/${'A'.repeat(64)}`],
  ['a code with other letters', `/v1/skip/${'g'.repeat(64)}`],
  ['something after the code', `/v1/skip/${A}/more`],
  ['the front page', '/'],
  ['another version', `/v2/skip/${A}`],
]) {
  r = await call('GET', pathname);
  expect(`${what}: not found`, `${r.status} ${r.headers.get('access-control-allow-origin')}`, '404 *');
}
for (const method of ['PUT', 'DELETE', 'PATCH']) {
  r = await call(method, `/v1/skip/${A}`);
  expect(`${method} is refused`, r.status, 405);
}
r = await call('OPTIONS', `/v1/skip/${A}`);
expect('a browser asking permission first gets it', `${r.status} ${r.headers.get('access-control-allow-origin')} ${r.headers.get('access-control-allow-methods')}`, '204 * GET, POST');
expect('refused requests stored nothing', relay.stored().length, 0);

relay.control.broken = true;
r = await call('GET', `/v1/skip/${A}`);
expect('a fault in the store is answered, not thrown', `${r.status} ${r.headers.get('access-control-allow-origin')}`, '503 *');
r = await call('POST', `/v1/skip/${A}`);
expect('…for a press too', r.status, 503);
relay.control.broken = false;

Date.now = realNow;
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
