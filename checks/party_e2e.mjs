// Party skips end to end, in real browsers. Three headless Chromes are three
// players, each with its own copy of the extension. FACEIT is a stand-in: the
// match room page and FACEIT's two data addresses are answered here, and
// www.faceit.com is pointed at this machine so nothing can reach the real
// site. The relay is the real Worker code from relay/, served locally.
// Usage: node party_e2e.mjs <extension folder> <relay folder>
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, sleep } from './cdp.mjs';
import { serveRelay } from './relay_local.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(process.argv[2]);
const out = path.join(here, 'output', 'party-e2e');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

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

const relay = await serveRelay(process.argv[3]);
console.log('     relay (the real Worker code) at', relay.url);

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
  // Its own copy of the extension (so the browser gives it its own ID), with the relay address filled in.
  const copy = path.join(out, `extension-${me}`);
  cpSync(extension, copy, { recursive: true });
  const addressFile = path.join(copy, 'shared', 'relay-address.js');
  const shipped = readFileSync(addressFile, 'utf8');
  if (!/const PARTY_RELAY_URL = '[^']*';/.test(shipped)) throw new Error('relay-address.js: no address line');
  writeFileSync(addressFile, shipped.replace(/const PARTY_RELAY_URL = '[^']*';/, `const PARTY_RELAY_URL = '${relay.url}';`));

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
      const size = box.classList.contains('dmq-small') ? 'small' : box.classList.contains('dmq-foldable') ? 'opened' : 'full';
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
    relayCalls: (method) => relay.seen.filter((r) => r.origin === `chrome-extension://${id}` && (!method || r.method === method)),
  };
  return player;
}

const ARMED = 'Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue.';
const SKIPPED = 'Don’t Miss Queue won’t requeue you after this match.';
const PARTY_SKIPPED = 'Don’t Miss Queue won’t requeue you after this match: your party skipped it.';
const players = [];
try {
  const [ana, ben, fay] = await Promise.all(['ana', 'ben', 'fay'].map(openPlayer));
  players.push(ana, ben, fay);
  expect('three browsers, three separate copies of the extension', new Set(players.map((p) => p.id)).size, 3);

  // ------------------------------------------------------------ match 1
  const M1 = '1-0a1b2c3d-1111-2222-3333-444455556666';
  await Promise.all(players.map((p) => p.goTo(M1)));
  await Promise.all(players.map((p) => p.countdown()));
  await until(async () => (await Promise.all(players.map((p) => p.note()))).every((n) => n !== 'none'));
  expect('as installed: the small note is under the timer in every browser', (await Promise.all(players.map((p) => p.note()))).join(' || '), [1, 2, 3].map(() => 'small: [Skip this match]').join(' || '));
  expect('as installed: with its arrow, and nothing saved', `${(await ana.arrow()).shown} ${JSON.stringify(await ana.saved())}`, 'true {}');
  await ana.shot('0-as-installed-small');
  // The rest reads the sentences, so everyone picks Full, as they would in the popup.
  await Promise.all(players.map((p) => p.save({ reminderSize: 'full' })));
  await sleep(300);
  expect('Full picked: the sentence and the button in every browser', (await Promise.all(players.map((p) => p.note()))).join(' || '), [1, 2, 3].map(() => `full: ${ARMED} [Skip this match]`).join(' || '));
  await until(() => players.every((p) => p.relayCalls('GET').length >= 1));
  expect('countdown: each asked FACEIT once who is signed in and once who is in the match, with no login token', players.map((p) => p.faceitCalls.join(' ')).join(' || '), [1, 2, 3].map(() => `GET /api/users/v1/sessions/me GET /api/match/v2/match/${M1}`).join(' || '));
  const codeOf = (p) => [...new Set(p.relayCalls().map((r) => r.url))];
  expect('countdown: each browser uses one address on the relay', players.map((p) => codeOf(p).length).join(' '), '1 1 1');
  expect('countdown: the two party members arrive at the same code', codeOf(ana)[0] === codeOf(ben)[0], true);
  expect('countdown: the other party has a different one', codeOf(fay)[0] !== codeOf(ana)[0], true);
  expect('countdown: the address is /v1/skip/ and 64 letters and digits', players.every((p) => /^\/v1\/skip\/[0-9a-f]{64}$/.test(codeOf(p)[0])), true);
  expect('countdown: nothing in it names the match, a party or a player', relay.seen.some((r) => /0a1b2c3d|party|ana|ben|fay/.test(r.url)), false);
  expect('countdown: the relay gets no cookie and no page address', relay.seen.every((r) => r.cookie === null && r.referer === null), true);
  expect('countdown: every call comes from an extension, not from the FACEIT page', relay.seen.every((r) => String(r.origin).startsWith('chrome-extension://')), true);
  expect('countdown: nothing is stored on the relay before a press', relay.relay.stored().length, 0);
  await ana.shot('1-countdown-full');

  const askedBefore = ana.relayCalls('GET').length;
  await sleep(4200);
  const rate = ana.relayCalls('GET').length - askedBefore;
  expect('countdown: the relay is asked about every 2 seconds while the tab is in front', rate >= 2 && rate <= 3, true);

  await ana.pressNote();
  await sleep(150);
  expect('skip: the one who pressed sees it at once', await ana.note(), `full: ${SKIPPED} [Undo]`);
  const arrived = Date.now();
  await until(async () => (await ben.note()).includes('party'), 4000, 50);
  console.log(`     the skip reached the party member after ${Date.now() - arrived} ms`);
  expect('skip: the party member’s note says the party skipped', await ben.note(), `full: ${PARTY_SKIPPED} [Undo]`);
  await ben.shot('2-party-skipped-full');
  await sleep(2500);
  expect('skip: the other party is untouched', await fay.note(), `full: ${ARMED} [Skip this match]`);
  expect('skip: the one who pressed still reads as their own skip', await ana.note(), `full: ${SKIPPED} [Undo]`);
  expect('skip: one press went to the relay, from the one who pressed', `${relay.seen.filter((r) => r.method === 'POST').length} ${ana.relayCalls('POST').length}`, '1 1');
  const stored = relay.relay.stored();
  expect('skip: the relay holds one code and a time, nothing else', `${stored.length} ${Object.keys(stored[0]).join(',')}`, '1 name,skippedAt,alarmAt');
  const benSaved = await ben.saved();
  expect('skip: saved in the member’s browser as a party skip', `${benSaved.skippedMatchId} ${benSaved.skippedByParty} ${benSaved.partySkipSeen?.at === stored[0].skippedAt}`, `${M1} true true`);
  expect('skip: saved for the presser as their own', `${(await ana.saved()).skippedMatchId} ${(await ana.saved()).skippedByParty}`, `${M1} false`);

  await ben.pressNote();
  await sleep(150);
  expect('undo by the member: armed again', await ben.note(), `full: ${ARMED} [Skip this match]`);
  await sleep(5000);
  expect('undo by the member: it stays that way while the relay still holds the skip', await ben.note(), `full: ${ARMED} [Skip this match]`);
  expect('undo: nothing was sent for it', relay.seen.filter((r) => r.method === 'POST').length, 1);

  await ana.pressNote();
  await sleep(300);
  await ana.pressNote();
  await until(async () => (await ben.note()).includes('party'), 4000, 50);
  expect('a new press reaches the member again', `${await ben.note()} / ${relay.seen.filter((r) => r.method === 'POST').length} sent`, `full: ${PARTY_SKIPPED} [Undo] / 2 sent`);

  // The sizes, as drawn.
  const fullHeight = await ben.noteHeight();
  await ben.save({ reminderSize: 'small' });
  await sleep(300);
  expect('small: the party skip on the button itself', await ben.note(), 'small: [Skipped by your party · Undo]');
  const smallHeight = await ben.noteHeight();
  console.log(`     note height: full ${fullHeight}px, small ${smallHeight}px`);
  expect('small: less than half the height of the full note', smallHeight === 40 && smallHeight < fullHeight / 2, true);
  await ben.shot('3-party-skipped-small');

  // The fold arrow on the small note.
  expect('full: no arrow', (await ana.arrow()).shown, false);
  const folded = await ben.arrow();
  expect('small: the fold arrow is in the corner, 8px in, pointing down', `${folded.shown} ${folded.size} ${folded.fromCorner} ${folded.points}`, 'true 24x24 8 8 down');
  expect('small: drawn in the card’s grey, 12px across', folded.drawn, 'rgb(167, 167, 167) 12');
  expect('small: the skip button stops short of it and stays in the middle of the card', `${folded.clearOfButton} ${folded.buttonCentred}`, 'true true');
  expect('small: the arrow says what it does', folded.says, 'false Don’t Miss Queue: show the whole note');
  expect('small: at rest it has no wash, and nothing about it is animated', `${folded.wash} | ${folded.still}`, 'rgba(0, 0, 0, 0) | 0s none none');
  await ben.pointAtArrow();
  expect('pointing at the arrow: a faint grey wash, and the note does not change', `${(await ben.arrow()).wash} | ${await ben.note()}`, 'rgba(255, 255, 255, 0.08) | small: [Skipped by your party · Undo]');
  await ben.pressArrow();
  expect('arrow pressed: the note opens to its sentence', await ben.note(), `opened: ${PARTY_SKIPPED} [Undo]`);
  const open = await ben.arrow();
  expect('arrow pressed: it has not moved, and now points up', `${open.at === folded.at} ${open.fromCorner} ${open.points}`, 'true 8 8 up');
  expect('arrow pressed: the sentence keeps clear of it, and it offers to fold', `${open.clearOfText} ${open.says}`, 'true true Don’t Miss Queue: fold the note');
  const openHeight = await ben.noteHeight();
  console.log(`     note height opened with the arrow: ${openHeight}px`);
  expect('arrow pressed: as tall as the full note', openHeight, fullHeight);
  expect('arrow pressed: nothing was saved by it', `${(await ben.saved()).reminderSize} ${(await ben.saved()).skippedByParty}`, 'small true');
  await ben.shot('3b-small-opened-with-the-arrow');
  await ben.pressArrow();
  expect('arrow pressed again: folded, same height as before', `${await ben.note()} ${await ben.noteHeight()}`, `small: [Skipped by your party · Undo] ${smallHeight}`);
  expect('…and the arrow is where it was', (await ben.arrow()).at, folded.at);
  await fay.save({ reminderSize: 'small' });
  await sleep(300);
  expect('small, nothing skipped: the button alone', await fay.note(), 'small: [Skip this match]');
  await fay.pressArrow();
  expect('small, nothing skipped, opened: it says whose button this is', await fay.note(), `opened: ${ARMED} [Skip this match]`);
  await fay.shot('4b-armed-small-opened');
  await fay.pressArrow();
  await fay.shot('4-armed-small');
  await fay.pressNote();
  await sleep(200);
  expect('small, skipped by you', await fay.note(), 'small: [Skipped · Undo]');
  await fay.shot('5-skipped-small');
  await fay.pressNote();
  await fay.save({ reminderSize: 'hidden' });
  await sleep(300);
  expect('hidden, nothing skipped: no note', await fay.note(), 'none');
  await fay.shot('6-hidden');
  await ben.save({ reminderSize: 'hidden' });
  await sleep(300);
  expect('hidden, skipped by the party: the small note stays so it can be undone', await ben.note(), 'small: [Skipped by your party · Undo]');
  await ben.save({ reminderSize: 'full' });
  await fay.save({ reminderSize: 'full' });
  await sleep(300);

  await Promise.all(players.map((p) => p.dodge(300)));
  await until(async () => (await fay.clicks()) === 1, 3000, 50);
  await sleep(1500);
  expect('dodge: neither party member presses Play, the other party’s player does, once', (await Promise.all(players.map((p) => p.clicks()))).join(' '), '0 0 1');
  console.log(`     Play pressed ${await fay.pressedAfter()} ms after it became usable (the last look ran while it was disabled)`);
  expect('dodge: the last look cost no time, Play was pressed as soon as it could be', (await fay.pressedAfter()) <= 30, true);
  expect('dodge: the note is gone', (await Promise.all(players.map((p) => p.note()))).join(' '), 'none none none');

  // ------------------------------------------------------------ match 2
  // A tab in the background, and a background script that has gone to sleep.
  const M2 = '1-ffffffff-9999-8888-7777-666655554444';
  await Promise.all(players.map((p) => p.goTo(M2)));
  await Promise.all(players.map((p) => p.countdown()));
  await until(async () => (await Promise.all(players.map((p) => p.note()))).every((n) => n !== 'none'));
  expect('next match: everyone is armed again', (await Promise.all(players.map((p) => p.note()))).every((n) => n === `full: ${ARMED} [Skip this match]`), true);
  await until(() => players.every((p) => p.relayCalls().some((r) => r.at > Date.now() - 1500)));
  expect('next match: a new code, the old one is not reused', codeOf(ana).length, 2);
  await ben.setHidden(true);
  await fay.setHidden(true);
  await sleep(2600);
  const benAsked = ben.relayCalls().length, fayAsked = fay.relayCalls().length;
  await ana.pressNote();
  await sleep(4500);
  expect('background tab: it does not ask the relay', `${ben.relayCalls().length - benAsked} ${fay.relayCalls().length - fayAsked}`, '0 0');
  expect('background tab: so the party’s skip has not arrived there yet', await ben.note(), `full: ${ARMED} [Skip this match]`);
  expect('background script put to sleep', `${await ben.stopBackground()} ${await fay.stopBackground()}`, 'true true');

  await ben.dodge(0);
  await fay.dodge(0);
  await until(async () => (await fay.clicks()) === 1, 3000, 25);
  await sleep(1500);
  expect('dodge in a background tab: the member asks one last time, finds the skip and leaves Play alone', `${await ben.clicks()} clicks, asked ${ben.relayCalls().length - benAsked} time`, '0 clicks, asked 1 time');
  expect('…and it is saved as a party skip', (await ben.saved()).skippedByParty, true);
  const woke = await fay.pressedAfter();
  console.log(`     other party, background script asleep: Play pressed ${woke} ms after the dodge`);
  expect('dodge with the background script asleep: it wakes, nobody skipped, Play is pressed well inside the wait', (await fay.clicks()) === 1 && woke < 800, true);

  // ------------------------------------------------------------ match 3
  // The relay stops answering, then is unreachable.
  const M3 = '1-12345678-aaaa-bbbb-cccc-ddddeeeeffff';
  await fay.goTo(M3);
  await fay.countdown();
  await until(() => fay.relayCalls().some((r) => r.url !== codeOf(fay)[0] && r.url !== codeOf(fay)[1]), 4000);
  relay.mode.hang = true;
  await fay.dodge(0);
  await sleep(600);
  expect('relay not answering: Play waits for it at first', await fay.clicks(), 0);
  await until(async () => (await fay.clicks()) === 1, 3000, 25);
  const waited = await fay.pressedAfter();
  console.log(`     relay not answering: Play pressed after ${waited} ms`);
  expect('relay not answering: Play is pressed anyway after about a second', (await fay.clicks()) === 1 && waited >= 950 && waited <= 1300, true);
  relay.mode.hang = false;

  const M4 = '1-87654321-ffff-eeee-dddd-ccccbbbbaaaa';
  relay.mode.down = true;
  await ana.goTo(M4);
  await ana.countdown();
  await until(async () => (await ana.note()) !== 'none');
  await sleep(1200);
  await ana.dodge(0);
  await until(async () => (await ana.clicks()) === 1, 3000, 25);
  const quick = await ana.pressedAfter();
  console.log(`     relay answering with an error: Play pressed after ${quick} ms`);
  expect('relay answering with an error: Play is pressed without the wait', (await ana.clicks()) === 1 && quick < 500, true);
  relay.mode.down = false;

  const errors = players.flatMap((p) => p.chrome.errors().map((e) => `${p.me}: ${e}`));
  expect('errors in any page', errors.join('; '), '');
} catch (error) {
  failed += 1;
  console.log('STOPPED:', error.stack ?? error.message);
} finally {
  players.forEach((p) => p.chrome.kill());
  await relay.close();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
