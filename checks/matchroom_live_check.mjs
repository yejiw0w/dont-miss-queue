// Drives the live match-room preview in headless Chrome with real mouse
// events, and checks that it behaves the way the extension's rules say.
// Usage: node matchroom_live_check.mjs <url of room 1> <folder for pictures>
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [url, shots] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const PORT = 9341;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'mrlive-'))}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });

let failed = 0;
function expect(name, got, wanted) {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` (wanted ${JSON.stringify(wanted)})`}`);
}

try {
  for (let i = 0; i < 50; i += 1) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { await sleep(200); } }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r));
  let nextId = 0; const waiting = new Map(); const problems = [];
  socket.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId += 1; waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result))); socket.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const centre = (selector) => run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const mouse = (type, at, extra = {}) => send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'none', ...extra });
  const pointAt = async (selector) => { const at = await centre(selector); await mouse('mouseMoved', at); await sleep(60); return at; };
  const press = async (selector) => {
    const at = await pointAt(selector);
    await mouse('mousePressed', at, { button: 'left', clickCount: 1 });
    await mouse('mouseReleased', at, { button: 'left', clickCount: 1 });
    await sleep(120);
  };
  const shoot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const look = () => run(`(() => {
    const note = document.querySelector('#room .dmq-reminder');
    const button = note?.querySelector('.dmq-reminder-action');
    const label = note?.querySelector('.dmq-reminder-action-label');
    const r = button?.getBoundingClientRect();
    const lr = label?.getBoundingClientRect();
    const bs = button && getComputedStyle(button);
    return {
      matchId: currentMatchId(),
      room: readMatchState() ?? (document.querySelector('#room .elsewhere b')?.textContent ?? 'empty'),
      note: !note ? 'hidden' : note.classList.contains('dmq-skipped') ? 'skipped' : 'armed',
      label: label?.textContent ?? null,
      wash: bs?.backgroundColor ?? null,
      moved: button ? [bs.transform, getComputedStyle(label).transform, bs.transitionDuration, bs.animationName].join(' ') : null,
      button: r ? [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(' ') : null,
      lettering: lr ? [lr.left, lr.top].map((n) => Math.round(n * 10) / 10).join(' ') : null,
      saved: document.getElementById('saved').textContent,
      last: document.querySelector('#log li:last-child')?.textContent ?? null,
    };
  })()`);

  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url });
  await sleep(1200);

  console.log('\nTHE BUTTON');
  // Park the pointer away from the note first.
  await mouse('mouseMoved', { x: 900, y: 700 }); await sleep(60);
  const rest = await look();
  expect('at rest', [rest.matchId, rest.room, rest.note, rest.label, rest.wash], ['1-preview-0001', 'connecting', 'armed', 'Skip this match', 'rgba(0, 0, 0, 0)']);
  expect('nothing set to move or fade', rest.moved, 'none none 0s none');

  const at = await pointAt('#room .dmq-reminder-action');
  const pointed = await look();
  expect('pointed at: faint orange wash', pointed.wash, 'rgba(255, 75, 0, 0.08)');
  expect('pointed at: button and lettering stay where they were', [pointed.button, pointed.lettering, pointed.moved], [rest.button, rest.lettering, rest.moved]);
  await shoot('1-pointed-at');

  await mouse('mousePressed', at, { button: 'left', clickCount: 1 }); await sleep(60);
  const held = await look();
  expect('held down: strongest wash, still in place', [held.wash, held.button, held.lettering], ['rgba(255, 75, 0, 0.24)', rest.button, rest.lettering]);
  await mouse('mouseReleased', at, { button: 'left', clickCount: 1 }); await sleep(150);
  const skipped = await look();
  expect('after the press: this match is skipped', [skipped.note, skipped.label, skipped.saved], ['skipped', 'Undo', 'saved: auto requeue on · skipped match: 1-preview-0001']);
  expect('after the press: the button has not moved', skipped.button, rest.button);
  expect('said so', skipped.last, 'Skip this match: this one match will be left alone.');
  await shoot('2-skipped');

  console.log('\nA DODGE AFTER SKIP THIS MATCH');
  await press('#room-state [data-state="cancelled"]'); await sleep(1400);
  let now = await look();
  expect('Play left alone', [now.room, now.last], ['cancelled', 'Play was left alone: you pressed Skip this match.']);

  console.log('\nUNDO, THEN A DODGE');
  await press('#room-state [data-state="connecting"]'); await sleep(200);
  now = await look();
  expect('back in the countdown the note still says skipped', [now.note, now.label], ['skipped', 'Undo']);
  await press('#room .dmq-reminder-action');
  now = await look();
  expect('Undo', [now.note, now.label, now.saved, now.last], ['armed', 'Skip this match', 'saved: auto requeue on · skipped match: none', 'Undo: requeue is back on for this match.']);
  await press('#room-state [data-state="cancelled"]'); await sleep(300);
  now = await look();
  expect('while FACEIT still has Play disabled, nothing is pressed', [now.room, await run(`document.querySelector('#room .play')?.disabled`)], ['cancelled', true]);
  await sleep(1100);
  now = await look();
  expect('once enabled, the extension presses Play', [now.room, now.last], ['Searching for a match…', 'Don’t Miss Queue pressed Play. FACEIT puts you back in the queue.']);
  await shoot('3-requeued');

  console.log('\nTHE SAME MATCH DODGED AGAIN');
  await press('#room-state [data-state="connecting"]'); await sleep(200);
  await press('#room-state [data-state="cancelled"]'); await sleep(1400);
  now = await look();
  expect('pressed once per match', [now.room, now.last], ['cancelled', 'Play was left alone: it presses Play once per match, and already has.']);

  console.log('\nSWITCHED OFF AND ON');
  await press('#room-state [data-state="connecting"]'); await sleep(200);
  await press('#setting [data-on="false"]'); await sleep(200);
  now = await look();
  expect('off: the note leaves', [now.note, now.saved, now.last], ['hidden', 'saved: auto requeue off · skipped match: none', 'The note left: auto requeue is off.']);
  await press('#room-state [data-state="cancelled"]'); await sleep(1400);
  now = await look();
  expect('off: a dodge is left alone', [now.room, now.last], ['cancelled', 'Play was left alone: auto requeue is off.']);
  await press('#setting [data-on="true"]'); await sleep(500);
  now = await look();
  expect('switched on after the dodge: still left alone', now.room, 'cancelled');
  await press('#room-state [data-state="elsewhere"]'); await sleep(200);
  now = await look();
  expect('no countdown, no note', [now.room, now.note], ['Match room', 'hidden']);

  console.log('\nTHE NEXT MATCH');
  await press('#next'); await sleep(1200);
  now = await look();
  expect('a new match starts armed, and the setting carried over', [now.matchId, now.note, now.saved], ['1-preview-0002', 'armed', 'saved: auto requeue on · skipped match: none']);
  await press('#room .dmq-reminder-action');
  now = await look();
  expect('skip match 2', [now.note, now.saved], ['skipped', 'saved: auto requeue on · skipped match: 1-preview-0002']);
  await press('#next'); await sleep(1200);
  now = await look();
  expect('match 3 is not affected by the skip of match 2', [now.matchId, now.note, now.label, now.saved], ['1-preview-0003', 'armed', 'Skip this match', 'saved: auto requeue on · skipped match: 1-preview-0002']);
  await press('#room-state [data-state="cancelled"]'); await sleep(1400);
  now = await look();
  expect('and a dodge of match 3 is requeued', [now.room, now.last], ['Searching for a match…', 'Don’t Miss Queue pressed Play. FACEIT puts you back in the queue.']);

  console.log('\nA ROOM OPENED ALREADY DODGED');
  await press('#reopen'); await sleep(2400);
  now = await look();
  expect('left alone', [now.matchId, now.room, now.last], ['1-preview-0003', 'cancelled', 'Play was left alone: the extension never saw this match counting down.']);

  console.log('\nKEYBOARD');
  await press('#room-state [data-state="connecting"]'); await sleep(200);
  await run(`document.querySelector('#room-state [data-state="elsewhere"]').focus()`);
  // Tab from this page's own controls would take a while to reach the note, so focus it the way Tab would.
  await run(`document.querySelector('#room .dmq-reminder-action').focus({ focusVisible: true })`);
  await mouse('mouseMoved', { x: 900, y: 700 }); await sleep(80);
  now = await look();
  const outline = await run(`(() => { const s = getComputedStyle(document.querySelector('#room .dmq-reminder-action')); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join(' '); })()`);
  expect('reached by keyboard: stronger wash and a thin outline', [now.wash, outline], ['rgba(255, 75, 0, 0.16)', 'solid 1px rgb(255, 75, 0) 1px']);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(150);
  now = await look();
  expect('Enter presses it', [now.note, now.label], ['skipped', 'Undo']);

  console.log('\nSTART OVER');
  await press('#reset'); await sleep(1200);
  now = await look();
  expect('back at match 1 with nothing saved', [now.matchId, now.note, now.saved], ['1-preview-0001', 'armed', 'saved: auto requeue on · skipped match: none']);

  expect('page errors', problems.join('; '), '');
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
} finally { chrome.kill(); }
process.exit(failed ? 1 : 0);
