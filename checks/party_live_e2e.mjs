// Party skips end to end against the LIVE relay: three headless Chromes are
// three players, each running the extension exactly as shipped, so its
// background script calls the deployed relay over the internet. FACEIT is a
// stand-in (the match room page and its two data addresses are answered here,
// and www.faceit.com is pointed at this machine). Match ids are random, so a
// run never meets what an earlier run left on the relay.
// Usage: node party_live_e2e.mjs <extension folder>
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(process.argv[2]);
const out = path.join(here, 'output', 'party-live-e2e');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const shippedAddress = readFileSync(path.join(extension, 'shared', 'relay-address.js'), 'utf8').match(/const PARTY_RELAY_URL = '([^']*)';/)[1];
console.log('     relay address as shipped:', shippedAddress || '(none)');
if (!shippedAddress) { console.log('no relay address in the extension: nothing to test'); process.exit(1); }

let failed = 0;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}
const until = async (condition, ms = 4000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await condition();
    if (value || Date.now() > end) return value;
    await sleep(step);
  }
};

const ROSTERS = {
  faction1: { roster: [['ana', 'party-1'], ['ben', 'party-1'], ['cy', 'solo-cy'], ['dee', 'solo-dee'], ['eli', 'solo-eli']] },
  faction2: { roster: [['fay', 'party-2'], ['gus', 'party-2'], ['hal', 'solo-hal'], ['ivy', 'solo-ivy'], ['jo', 'solo-jo']] },
};
const matchPayload = () => ({ payload: { teams: Object.fromEntries(Object.entries(ROSTERS).map(([side, t]) => [side, { roster: t.roster.map(([id, partyId]) => ({ id, nickname: id, partyId })) }])) } });
const roomUrl = (matchId) => `https://www.faceit.com/en/cs2/room/${matchId}`;

const ROOM_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stand-in match room</title><link rel="icon" href="data:,">
<style>
  html { background: #0b0b0b; color: #f1f1f1; font: 14px/1.5 system-ui, -apple-system, sans-serif; }
  body { margin: 0; padding: 24px; }
  .frame { box-sizing: border-box; width: 401px; padding: 28px; border: 1px solid #2a2a2a; border-radius: 10px; background: #121212; }
  .connect { text-align: center; }
  .connect h6 { margin: 0 0 8px; font: 600 16px/1.25 system-ui, sans-serif; color: #e4e4e4; }
  .connect h5 { margin: 0 0 24px; font: 700 22px/1.25 system-ui, sans-serif; color: #ff4b00; }
  .row-title { margin: 0 0 8px; font-weight: 600; text-align: left; }
  .row { display: flex; align-items: center; height: 48px; padding: 0 14px; border-radius: 4px; background: #1d1d1d; color: #d0d0d0; font-weight: 600; }
  .cancelled { padding: 20px; border-radius: 4px; background: #1d1d1d; text-align: center; }
  .play { width: 100%; height: 40px; border: 0; border-radius: 4px; background: #ff4b00; color: #f1f1f1; font: 700 14px/1 system-ui, sans-serif; text-transform: uppercase; }
  .play:disabled { background: #383838; color: #6f6f6f; }
</style></head><body><div class="frame"><div id="room"></div></div>
<script>
  const room = document.getElementById('room');
  window.__room = {
    clicks: 0, cancelledAt: null, clickedAt: null,
    connecting() {
      room.innerHTML = '<div class="Ready__Container-sc-3a6b7489-0 dDWFoE connect"><h6>Time to connect</h6><h5>02:47</h5><p class="row-title">Server</p><div class="row">Chicago</div></div>';
    },
    cancelled(usableAfterMs) {
      room.innerHTML = '<div class="MatchRoomCancelled__StyledCard-sc-1f2e3d4c-0 kLmNoP cancelled"><b>Priority Requeue Activated!</b><p>A player failed to connect.</p><button type="button" class="MatchRoomCancelled__StyledButton-sc-1f2e3d4c-3 qRsTuV play" disabled>Play</button></div>';
      const button = room.querySelector('button');
      button.addEventListener('click', () => { this.clicks += 1; this.clickedAt = performance.now(); });
      this.cancelledAt = performance.now();
      const enable = () => { button.disabled = false; this.usableAt = performance.now(); };
      if (usableAfterMs > 0) setTimeout(enable, usableAfterMs); else enable();
    },
  };
</script></body></html>`;

async function openPlayer(me) {
  // Its own copy of the extension, exactly as shipped (a copy so that the browser gives each player its own ID).
  const copy = path.join(out, `extension-${me}`);
  cpSync(extension, copy, { recursive: true });

  const chrome = await launchChrome(['--host-resolver-rules=MAP www.faceit.com 127.0.0.1']);
  const { id } = await chrome.send('Extensions.loadUnpacked', { path: copy });
  await sleep(1000);
  const { sessionId: page } = await chrome.openPage(null, { width: 460, height: 420, scale: 2 });

  const faceitCalls = [];
  let world = null; // the content scripts' own JavaScript world in the current page
  chrome.onEvent((message) => {
    if (message.sessionId !== page) return;
    if (message.method === 'Runtime.executionContextsCleared') world = null;
    if (message.method === 'Runtime.executionContextCreated') {
      const context = message.params.context;
      if (context.auxData?.type === 'isolated' && String(context.origin).startsWith(`chrome-extension://${id}`)) world = context.id;
    }
    if (message.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = message.params;
    const url = new URL(request.url);
    const reply = (status, type, body) => chrome.send('Fetch.fulfillRequest', {
      requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: type }], body: Buffer.from(body).toString('base64'),
    }, page).catch(() => {});
    if (url.hostname !== 'www.faceit.com') { chrome.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, page).catch(() => {}); return; }
    if (url.pathname.startsWith('/api/')) faceitCalls.push(`${request.method} ${url.pathname}${request.headers.Authorization ? ' +authorization' : ''}`);
    if (/^\/[a-z]+\/cs2\/room\/[\w-]+$/.test(url.pathname)) reply(200, 'text/html; charset=utf-8', ROOM_PAGE);
    else if (url.pathname === '/api/users/v1/sessions/me') reply(200, 'application/json', JSON.stringify({ result: 'OK', payload: { id: me, nickname: me, email: `${me}@example.com` } }));
    else if (/^\/api\/match\/v2\/match\/[\w-]+$/.test(url.pathname)) reply(200, 'application/json', JSON.stringify(matchPayload()));
    else reply(404, 'text/plain', 'not found');
  });
  await chrome.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, page);

  const inPage = (expression) => chrome.evaluate(page, expression);
  const inExtension = async (expression) => {
    await until(() => world !== null, 3000, 50);
    const reply = await chrome.send('Runtime.evaluate', { expression, contextId: world, returnByValue: true, awaitPromise: true }, page);
    if (reply.exceptionDetails) throw new Error(`in the extension's page script: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`);
    return reply.result.value;
  };
  const player = {
    me, id, chrome, faceitCalls, origin: `chrome-extension://${id}`,
    async goTo(matchId) {
      world = null;
      await chrome.send('Page.navigate', { url: roomUrl(matchId) }, page);
      await until(() => inPage('typeof window.__room === "object"').catch(() => false), 5000);
    },
    countdown: () => inPage('window.__room.connecting()'),
    dodge: (usableAfterMs = 300) => inPage(`window.__room.cancelled(${usableAfterMs})`),
    clicks: () => inPage('window.__room.clicks'),
    /** Milliseconds from the Play button becoming usable to the extension pressing it. */
    pressedAfter: () => inPage('window.__room.clickedAt === null ? null : Math.round(window.__room.clickedAt - window.__room.usableAt)'),
    /** What the note says, read from the page as drawn: 'none', or size, visible sentence and button. */
    note: () => inPage(`(() => {
      const box = document.querySelector('.dmq-reminder');
      if (!box) return 'none';
      const seen = (el) => getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
      const sentence = [...box.querySelectorAll('.dmq-reminder-text')].filter(seen).map((p) => p.textContent).join(' | ');
      const button = [...box.querySelectorAll('.dmq-reminder-action > span')].filter(seen).map((s) => s.textContent).join(' · ');
      const under = box.previousElementSibling?.tagName === 'H5' ? '' : ' (NOT under the timer)';
      const size = box.classList.contains('dmq-folded') ? 'folded' : 'open';
      return size + ': ' + (sentence ? sentence + ' ' : '') + '[' + button + ']' + under;
    })()`),
    /** The fold arrow as drawn: whether it is there, where, and what is around it. */
    arrow: () => inPage(`(() => {
      const box = document.querySelector('.dmq-reminder'), fold = box?.querySelector('.dmq-reminder-fold');
      if (!fold) return null;
      const round = (n) => Math.round(n * 10) / 10;
      const b = fold.getBoundingClientRect(), c = box.getBoundingClientRect();
      const texts = box.querySelector('.dmq-reminder-texts'), t = texts.getBoundingClientRect();
      const action = box.querySelector('.dmq-reminder-action').getBoundingClientRect();
      return {
        shown: getComputedStyle(fold).display !== 'none',
        size: round(b.width) + 'x' + round(b.height),
        at: round(b.left) + ' ' + round(b.top),
        fromCorner: round(b.top - c.top) + ' ' + round(c.right - b.right),
        points: fold.querySelector('path').getAttribute('d').includes('8l') ? 'down' : 'up',
        drawn: getComputedStyle(fold.querySelector('svg')).stroke + ' ' + round(fold.querySelector('svg').getBoundingClientRect().width),
        clearOfText: t.width === 0 || t.right - parseFloat(getComputedStyle(texts).paddingRight) <= b.left,
        clearOfButton: action.right <= b.left || action.top >= b.bottom,
        buttonCentred: Math.abs((action.left + action.right) / 2 - (c.left + c.right) / 2) < 0.6,
        wash: getComputedStyle(fold).backgroundColor,
        still: getComputedStyle(fold).transitionDuration + ' ' + getComputedStyle(fold).animationName + ' ' + getComputedStyle(fold.querySelector('svg')).transform,
        says: fold.getAttribute('aria-expanded') + ' ' + fold.getAttribute('aria-label'),
      };
    })()`),
    async pointAtArrow() {
      const [x, y] = await inPage(`(() => { const b = document.querySelector('.dmq-reminder-fold').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page);
      return [x, y];
    },
    async pressArrow() {
      const [x, y] = await this.pointAtArrow();
      for (const type of ['mousePressed', 'mouseReleased']) await chrome.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, page);
      await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 440, y: 400 }, page);
      await sleep(120);
    },
    noteHeight: () => inPage(`Math.round(document.querySelector('.dmq-reminder')?.getBoundingClientRect().height ?? 0)`),
    async pressNote() {
      const [x, y] = await inPage(`(() => { const b = document.querySelector('.dmq-reminder-action').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await chrome.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
      }
      await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 440, y: 400 }, page);
    },
    saved: () => inExtension('chrome.storage.local.get().then((s) => JSON.stringify(s))').then(JSON.parse),
    save: (changes) => inExtension(`chrome.storage.local.set(${JSON.stringify(changes)})`),
    /** Makes the page believe it is in a background tab, or back in front. */
    setHidden: (hidden) => inExtension(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')); document.hidden`),
    async stopBackground() {
      // Something may wake it again straight away (a saved setting, say), so try a few times.
      for (let tries = 0; tries < 4; tries += 1) {
        const worker = (await chrome.send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
        if (!worker) return true;
        await chrome.send('Target.closeTarget', { targetId: worker.targetId }).catch(() => {});
        await sleep(500);
      }
      return !(await chrome.send('Target.getTargets')).targetInfos.some((t) => t.type === 'service_worker' && t.url.includes(id));
    },
    async shot(name) {
      const { data } = await chrome.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 460, height: 420, scale: 1 } }, page);
      writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
  return player;
}

const ARMED = 'open: Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue. [Skip this match]';
const SKIPPED = 'open: Don’t Miss Queue won’t requeue you after this match. [Undo]';
const PARTY_SKIPPED = 'open: Don’t Miss Queue won’t requeue you after this match: your party skipped it. [Undo]';
const players = [];
try {
  const [ana, ben, fay] = await Promise.all(['ana', 'ben', 'fay'].map(openPlayer));
  players.push(ana, ben, fay);

  // ------------------------------------------------------------ match 1
  const M1 = `1-${randomUUID()}`;
  await Promise.all(players.map((p) => p.goTo(M1)));
  await Promise.all(players.map((p) => p.countdown()));
  await until(async () => (await Promise.all(players.map((p) => p.note()))).every((n) => n !== 'none'));
  expect('as shipped: the note is under the timer, open, in every browser', (await Promise.all(players.map((p) => p.note()))).join(' || '), [1, 2, 3].map(() => ARMED).join(' || '));
  await sleep(2500); // every browser has found its party and asked the relay at least once

  await ana.pressNote();
  await sleep(150);
  expect('skip: the one who pressed sees it at once', await ana.note(), SKIPPED);
  const pressedAt = Date.now();
  await until(async () => (await ben.note()).includes('party'), 6000, 50);
  console.log(`     through the live relay, the skip reached the party member after ${Date.now() - pressedAt} ms`);
  expect('skip: the party member’s note says the party skipped', await ben.note(), PARTY_SKIPPED);
  await ben.shot('1-party-skip-through-the-live-relay');
  await sleep(3000);
  expect('skip: the other party is untouched, and the presser still reads as their own', `${await fay.note()} | ${await ana.note()}`, `${ARMED} | ${SKIPPED}`);
  const benSaved = await ben.saved();
  expect('skip: saved in the member’s browser as a party skip, with the relay’s time', `${benSaved.skippedMatchId === M1} ${benSaved.skippedByParty} ${Number.isInteger(benSaved.partySkipSeen?.at)}`, 'true true true');

  await ben.pressNote();
  await sleep(150);
  expect('undo by the member: armed again', await ben.note(), ARMED);
  await sleep(5000);
  expect('undo by the member: it stays that way while the relay still holds the skip', await ben.note(), ARMED);
  await ana.pressNote();
  await sleep(400);
  await ana.pressNote();
  await until(async () => (await ben.note()).includes('party'), 6000, 50);
  expect('a new press reaches the member again', await ben.note(), PARTY_SKIPPED);

  await Promise.all(players.map((p) => p.dodge(300)));
  await until(async () => (await fay.clicks()) === 1, 4000, 50);
  await sleep(1500);
  expect('dodge: neither party member presses Play, the other party’s player does, once', (await Promise.all(players.map((p) => p.clicks()))).join(' '), '0 0 1');
  console.log(`     Play pressed ${await fay.pressedAfter()} ms after it became usable`);

  // ------------------------------------------------------------ match 2
  // Tabs in the background and background scripts asleep: only the last look at the dodge.
  const M2 = `1-${randomUUID()}`;
  await Promise.all(players.map((p) => p.goTo(M2)));
  await Promise.all(players.map((p) => p.countdown()));
  await until(async () => (await Promise.all(players.map((p) => p.note()))).every((n) => n !== 'none'));
  expect('next match: everyone is armed again', (await Promise.all(players.map((p) => p.note()))).every((n) => n === ARMED), true);
  await sleep(2500);
  await ben.setHidden(true);
  await fay.setHidden(true);
  await sleep(2600);
  await ana.pressNote();
  await sleep(4000);
  expect('background tab: the party’s skip has not arrived there', await ben.note(), ARMED);
  expect('background scripts put to sleep', `${await ben.stopBackground()} ${await fay.stopBackground()}`, 'true true');
  await ben.dodge(0);
  await fay.dodge(0);
  await until(async () => (await fay.clicks()) === 1, 4000, 25);
  await sleep(1500);
  expect('dodge in a background tab: the last look finds the skip on the live relay, Play is left alone', `${await ben.clicks()} ${(await ben.saved()).skippedByParty}`, '0 true');
  const woke = await fay.pressedAfter();
  console.log(`     other party, background script asleep, live relay: Play pressed ${woke} ms after the dodge`);
  expect('dodge with nobody skipping: Play is pressed well inside the one-second wait', (await fay.clicks()) === 1 && woke < 900, true);

  const errors = players.flatMap((p) => p.chrome.errors().map((e) => `${p.me}: ${e}`));
  expect('errors in any page', errors.join('; '), '');
} catch (error) {
  failed += 1;
  console.log('STOPPED:', error.stack ?? error.message);
} finally {
  players.forEach((p) => p.chrome.kill());
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
