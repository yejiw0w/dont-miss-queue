// Opens the real match-room reminder on a stand-in page in headless Chrome and
// reports what the pointer and the Tab key do to it.
// Usage: node check_hover.mjs <extension folder>
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = process.argv[2];
const SERVER_PORT = 8767;
const ROOM_PORT = 8768;
const DEBUG_PORT = 9334;
const BASE = `http://127.0.0.1:${SERVER_PORT}`;
const out = path.join(here, 'output', 'hover-check');
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'hover-check-'))}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });

let failed = 0;
let roomServer = null;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}

const HOP = 'matrix(1, 0, 0, 1, 0, -3)';

async function openPage(url, width, height) {
  const target = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r));
  let nextId = 0;
  const waiting = new Map();
  const problems = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
    if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.text);
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const { text, url: where } = message.params.entry;
      // A browser tab asks for a site icon by itself; an extension popup doesn't.
      if (!String(where).endsWith('/favicon.ico')) problems.push(`${text} [${where}]`);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId += 1;
    waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.navigate', { url });
  await sleep(900);
  return {
    problems,
    evaluate: async (expression) => {
      const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (reply.exceptionDetails) {
        throw new Error(`in page: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text} | page problems: ${problems.join('; ')}`);
      }
      return reply.result.value;
    },
    shot: async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
    },
    mouse: (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra }),
    tab: async (shift = false) => {
      const modifiers = shift ? 8 : 0;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers });
    },
  };
}

const RECT = `const r = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 10) / 10).join(' '); };`;

try {
  for (let i = 0; i < 50; i += 1) {
    try { await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); break; } catch { await sleep(200); }
  }

  // The popup is checked in a real Chrome by load_real.mjs; this file covers the match-room reminder.
  // ------------------------------------------------------------- reminder
  console.log('\nMATCH-ROOM REMINDER');
  // A stand-in for FACEIT's connect countdown, with the extension's real
  // stylesheet and scripts loaded from the extension folder.
  const roomPage = `<!doctype html><html><head><meta charset="utf-8">
    <style>
      html { background: #121212; color: #f1f1f1; font: 14px/1.5 system-ui, sans-serif; }
      body { margin: 0; padding: 20px; }
      .room { width: 345px; text-align: center; }
      .room h6 { margin: 0 0 8px; font: 600 16px/1.25 system-ui, sans-serif; }
      .room h5 { margin: 0 0 24px; font: 700 22px/1.25 system-ui, sans-serif; color: #ff4b00; }
      .prefs { height: 48px; border-radius: 4px; background: #1d1d1d; }
    </style>
    <link rel="stylesheet" href="/content/reminder.css">
    </head><body>
    <div class="room Ready__Container-sc-3a6b7489-0 dDWFoE">
      <h6>Time to connect</h6><h5 class="styles__CountdownContainer-sc-1 x">02:41</h5>
      <div class="prefs Ready__MatchPreferencesContainer-sc-3a6b7489-1 y"></div>
    </div>
    <script src="/content/faceit-page.js"></script>
    <script src="/content/reminder.js"></script>
    <script>
      let skipped = false;
      const reminder = createReminder(() => { skipped = !skipped; reminder.show({ skipped, byParty: false, folded: false }); });
      reminder.show({ skipped, byParty: false, folded: false });
    </script></body></html>`;
  const TYPES = { '.css': 'text/css', '.js': 'text/javascript' };
  roomServer = http.createServer((request, response) => {
    const name = request.url.split('?')[0];
    try {
      const body = name === '/room.html' ? roomPage : readFileSync(path.join(extension, name));
      response.writeHead(200, { 'Content-Type': name === '/room.html' ? 'text/html; charset=utf-8' : TYPES[path.extname(name)], 'Cache-Control': 'no-store' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(ROOM_PORT, '127.0.0.1');
  const ROOM_URL = `http://127.0.0.1:${ROOM_PORT}/room.html`;
  const lookRoom = (page) => page.evaluate(`(() => {
    ${RECT}
    const box = document.querySelector('.dmq-reminder');
    const button = box.querySelector('.dmq-reminder-action');
    const label = button.querySelector('.dmq-reminder-action-label');
    const cs = getComputedStyle(button);
    return {
      label: label.textContent,
      hover: button.matches(':hover'),
      wash: cs.backgroundColor,
      outline: cs.outlineStyle === 'none' ? 'none' : cs.outlineWidth + ' ' + cs.outlineStyle + ' ' + cs.outlineColor + ' offset ' + cs.outlineOffset,
      moved: getComputedStyle(label).transform + ' ' + cs.transform,
      underline: getComputedStyle(label).textDecorationLine,
      shapes: getComputedStyle(label, '::before').content + ' ' + getComputedStyle(label, '::after').content,
      type: [cs.fontWeight, cs.fontSize + '/' + cs.lineHeight, cs.letterSpacing, cs.textTransform, cs.color].join(' '),
      shape: [cs.height, 'r ' + cs.borderRadius, 'pad ' + cs.padding, cs.cursor].join(' '),
      fade: cs.transitionDuration + ' ' + cs.animationName,
      boxRect: r(box), buttonRect: r(button), labelRect: r(label),
      insideCard: (() => { const a = box.getBoundingClientRect(), b = button.getBoundingClientRect(); return [b.left - a.left, a.right - b.right, a.bottom - b.bottom].map((n) => Math.round(n * 10) / 10).join(' '); })(),
      before: box.previousElementSibling && box.previousElementSibling.tagName,
      after: box.nextElementSibling && box.nextElementSibling.className.split(' ')[0],
    };
  })()`);
  const NONE = 'rgba(0, 0, 0, 0)', POINTED = 'rgba(255, 75, 0, 0.08)', FOCUSED = 'rgba(255, 75, 0, 0.16)', PRESSED = 'rgba(255, 75, 0, 0.24)';

  const room = await openPage(ROOM_URL, 400, 280);
  let m = await lookRoom(room);
  const boxAtRest = m.boxRect;
  const buttonAtRest = m.buttonRect;
  console.log('     box:', m.boxRect, '| button:', m.buttonRect, '| label:', m.labelRect);
  expect('placed after the timer, before the preferences', `${m.before} ${m.after}`, 'H5 prefs');
  expect('label', m.label, 'Skip this match');
  expect('lettering is small orange capitals', m.type, '700 12px/16px 0.48px uppercase rgb(255, 75, 0)');
  expect('button is 28px tall with FACEIT’s 4px corners', m.shape, '28px r 4px pad 0px pointer');
  expect('it spans the card, 6px in from its sides and bottom', m.insideCard, '6 6 6');
  expect('the card is the size it was in option 1 (89px), give or take two pixels', Math.abs(Number(m.boxRect.split(' ')[3]) - 89.1) < 2, true);
  expect('at rest: no wash, no outline', `${m.wash} ${m.outline}`, `${NONE} none`);
  expect('nothing is animated', m.fade, '0s none');
  expect('no hop, underline or blob left', `${m.moved} | ${m.underline} | ${m.shapes}`, 'none none | none | none none');
  await room.shot('room-1-rest');

  const [bx, by, bw, bh] = buttonAtRest.split(' ').map(Number);
  const [lx, , lw] = m.labelRect.split(' ').map(Number);
  const centreX = Math.round(bx + bw / 2);
  const centreY = Math.round(by + bh / 2);

  await room.mouse('mouseMoved', centreX, centreY);
  m = await lookRoom(room);
  expect('pointing: FACEIT’s 8% orange wash', m.wash, POINTED);
  expect('pointing: nothing moves, no outline, no underline', `${m.moved} | ${m.outline} | ${m.underline} | ${m.buttonRect}`, `none none | none | none | ${buttonAtRest}`);
  await room.shot('room-2-pointing');
  await room.mouse('mouseMoved', Math.round(bx + 2), Math.floor(by + bh - 1));
  m = await lookRoom(room);
  expect('pointing at the button’s far corner: still washed', `${m.hover} ${m.wash}`, `true ${POINTED}`);
  await room.mouse('mouseMoved', Math.round(bx - 4), centreY);
  m = await lookRoom(room);
  expect('pointing at the card’s padding beside it: no wash', `${m.hover} ${m.wash}`, `false ${NONE}`);

  // Press at the right-hand end of "Skip this match", which is past the end of "Undo".
  const endX = Math.floor(lx + lw - 3);
  await room.mouse('mouseMoved', endX, centreY);
  await room.mouse('mousePressed', endX, centreY, { button: 'left', clickCount: 1 });
  m = await lookRoom(room);
  expect('button down: FACEIT’s 24% wash, nothing picked yet', `${m.wash} ${m.label}`, `${PRESSED} Skip this match`);
  await room.shot('room-3-pressed');
  await room.mouse('mouseReleased', endX, centreY, { button: 'left', clickCount: 1 });
  m = await lookRoom(room);
  expect('button up: label now', m.label, 'Undo');
  expect('…pointer still on the button, back to the 8% wash', `${m.hover} ${m.wash}`, `true ${POINTED}`);
  expect('…box and button have not moved', `${m.boxRect} | ${m.buttonRect}`, `${boxAtRest} | ${buttonAtRest}`);
  expect('…no outline after a mouse click', m.outline, 'none');
  await room.mouse('mouseMoved', endX + 1, centreY);
  await room.shot('room-4-undo-pointing');
  await room.mouse('mousePressed', endX + 1, centreY, { button: 'left', clickCount: 1 });
  await room.mouse('mouseReleased', endX + 1, centreY, { button: 'left', clickCount: 1 });
  m = await lookRoom(room);
  expect('second click without moving: label back to', m.label, 'Skip this match');
  expect('second click: box and button have not moved', `${m.boxRect} | ${m.buttonRect}`, `${boxAtRest} | ${buttonAtRest}`);

  const roomKeys = await openPage(ROOM_URL, 400, 280);
  await roomKeys.tab();
  m = await lookRoom(roomKeys);
  expect('Tab: focus is on the button', await roomKeys.evaluate(`document.activeElement.className`), 'dmq-reminder-action');
  expect('Tab: FACEIT’s 16% wash and thin orange outline', `${m.wash} | ${m.outline}`, `${FOCUSED} | 1px solid rgb(255, 75, 0) offset 1px`);
  expect('Tab: no underline, nothing moves', `${m.underline} | ${m.moved}`, 'none | none none');
  await roomKeys.shot('room-5-tab');
  await roomKeys.evaluate(`document.activeElement.click()`);
  m = await lookRoom(roomKeys);
  expect('pressed by keyboard: label now', m.label, 'Undo');
  expect('pressed by keyboard: still marked as focused', `${m.wash} | ${m.outline}`, `${FOCUSED} | 1px solid rgb(255, 75, 0) offset 1px`);
  expect('page errors on the stand-in room', [...room.problems, ...roomKeys.problems].join('; '), '');
} finally {
  chrome.kill();
  roomServer?.close();
  roomServer?.closeAllConnections();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
