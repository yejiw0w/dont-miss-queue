// Drives the next-version preview page in a real Chrome with real mouse
// presses, to make sure the page handed over works.
// Usage: node next_version_check.mjs <url of room 1> <folder for pictures> <extension folder>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchChrome, sleep } from './cdp.mjs';

const url = process.argv[2];
const out = path.resolve(process.argv[3]);
const version = JSON.parse(readFileSync(path.join(path.resolve(process.argv[4]), 'manifest.json'), 'utf8')).version;
mkdirSync(out, { recursive: true });
let failed = 0;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}
const chrome = await launchChrome(['--allow-file-access-from-files']);
try {
  const { sessionId: page } = await chrome.openPage(url, { width: 1104, height: 1000 });
  const run = (expression) => chrome.evaluate(page, expression);
  const until = async (expression, ms = 4000) => { const end = Date.now() + ms; for (;;) { const v = await run(expression); if (v || Date.now() > end) return v; await sleep(80); } };
  const click = async ([x, y]) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await chrome.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
    }
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, page);
    await sleep(150);
  };
  const middle = (selector) => run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  const press = async (selector) => click(await middle(selector));
  const inFrame = (frame, id) => run(`(() => { const f = document.querySelector(${JSON.stringify(frame)}); f.scrollIntoView({ block: 'center' }); const fr = f.getBoundingClientRect(), b = f.contentDocument.getElementById('${id}').nextElementSibling.getBoundingClientRect(); return [fr.left + f.clientLeft + b.left + b.width / 2, fr.top + f.clientTop + b.top + b.height / 2]; })()`);
  const inPopup = (id) => inFrame('#real-popup', id);
  const warningIn = (frame) => run(`(() => { const f = document.querySelector(${JSON.stringify(frame)}), w = f.contentDocument.getElementById('hidden-warning'), cs = f.contentWindow.getComputedStyle(w); return (cs.visibility === 'visible' && cs.display !== 'none' ? 'shown' : 'not shown') + ', frame ' + f.clientHeight + 'px'; })()`);
  const note = () => run(`(() => {
    const box = document.querySelector('#room .dmq-reminder');
    if (!box) return 'none';
    const seen = (el) => getComputedStyle(el).visibility === 'visible' && el.getClientRects().length > 0;
    const sentence = [...box.querySelectorAll('.dmq-reminder-text')].filter(seen).map((p) => p.textContent).join(' | ');
    const button = [...box.querySelectorAll('.dmq-reminder-action > span')].filter(seen).map((s) => s.textContent).join(' · ');
    return (box.classList.contains('dmq-small') ? 'small' : box.classList.contains('dmq-foldable') ? 'opened' : 'full') + ': ' + (sentence ? sentence + ' ' : '') + '[' + button + ']';
  })()`);
  const log = () => run(`[...document.querySelectorAll('#log li')].map((l) => l.textContent).join(' // ')`);
  const roomText = () => run(`document.getElementById('room').innerText.replace(/\\s+/g, ' ').trim()`);
  const ARMED = 'full: Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue. [Skip this match]';
  const shot = async (name) => {
    const size = await run('[document.documentElement.scrollWidth, document.documentElement.scrollHeight]');
    await run('window.scrollTo(0, 0)');
    const { data } = await chrome.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size[0], height: size[1], scale: 1 } }, page);
    writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };

  await until(`!!document.querySelector('#room .dmq-reminder')`);
  await sleep(600);
  const SMALL = 'small: [Skip this match]';
  expect('as installed: the small note is under the timer', await note(), SMALL);
  expect('the real popup is on the page, as installed: On, and Small', await run(`(() => { const d = document.getElementById('real-popup').contentDocument; return d.getElementById('version').textContent + ' ' + d.body.classList.contains('ready') + ' ' + d.getElementById('auto-requeue-on').checked + ' ' + d.getElementById('reminder-size-small').checked; })()`), `v${version} true true true`);
  expect('its frame is as tall as the popup', await run(`(() => { const f = document.getElementById('real-popup'); return Math.abs(f.clientHeight - f.contentDocument.body.getBoundingClientRect().height) <= 1; })()`), true);
  expect('the popup’s fonts loaded', await run(`(() => { const d = document.getElementById('real-popup').contentDocument; return d.fonts.check('500 22px Cooper') + ' ' + d.fonts.check('11px "Courier Prime Sans"'); })()`), 'true true');
  expect('every state of the note is laid out', await run(`document.querySelectorAll('#gallery figure .dmq-reminder').length + ' notes, ' + document.querySelectorAll('#gallery .nothing').length + ' empty'`), '11 notes, 1 empty');
  expect('the small ones carry the arrow, the full ones do not', await run(`[...document.querySelectorAll('#gallery figure .dmq-reminder')].map((n) => (getComputedStyle(n.querySelector('.dmq-reminder-fold')).display === 'none' ? '-' : n.classList.contains('dmq-small') ? 'v' : '^')).join('')`), '---vvv^^^vv');
  await shot('1-as-opened');

  await click(await inPopup('reminder-size-full'));
  expect('popup, Full: the sentence appears at once', await note(), ARMED);
  await click(await inPopup('reminder-size-small'));
  expect('popup, Small: the note shrinks at once', await note(), SMALL);
  await press('#room .dmq-reminder-fold');
  expect('the arrow on the small note opens it to its sentence', await note(), 'opened: Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue. [Skip this match]');
  expect('…and the popup still says Small', await run(`document.getElementById('real-popup').contentDocument.getElementById('reminder-size-small').checked`), true);
  await press('#room .dmq-reminder-fold');
  expect('…and folds it again', await note(), 'small: [Skip this match]');
  await shot('1b-small-with-arrow');
  expect('popup, before Hidden: no warning', await warningIn('#real-popup'), 'not shown, frame 187px');
  await click(await inPopup('reminder-size-hidden'));
  expect('popup, Hidden: the note goes', await note(), 'none');
  await sleep(150);
  expect('popup, Hidden: the warning shows, and the popup has grown by its one line', await warningIn('#real-popup'), 'shown, frame 201px');
  await shot('1c-hidden-with-warning');
  await click(await inPopup('reminder-size-full'));
  expect('popup, Full: it is back', await note(), ARMED);

  await press('#friend-skips');
  await until(`!!document.querySelector('#room .dmq-by-party')`);
  expect('a party member presses Skip: the note says so', await note(), 'full: Don’t Miss Queue won’t requeue you after this match: your party skipped it. [Undo]');
  expect('…and the log says how long it took', /A party member pressed Skip this match\. \/\/ Don’t Miss Queue heard it (\d+ ms|\d\.\d s) later/.test(await log()), true);
  await click(await inPopup('reminder-size-hidden'));
  expect('Hidden while skipped by the party: the small note stays', await note(), 'small: [Skipped by your party · Undo]');
  await shot('2-party-skip-hidden-size');
  await click(await inPopup('reminder-size-full'));
  await press('#room .dmq-reminder-action');
  expect('Undo: armed again', await note(), ARMED);
  await sleep(4500);
  expect('…and the party’s skip does not come back', await note(), ARMED);

  await press('[data-front="no"]');
  await sleep(300);
  await press('#friend-skips');
  await sleep(3200);
  expect('tab in the background: a new party skip is not picked up yet', await note(), ARMED);
  await press('[data-state="cancelled"]');
  await sleep(2600);
  expect('dodge: the last look finds it, and Play is left alone', (await roomText()).includes('Priority Requeue Activated!') && /asked the relay one last time\. \/\/ Play was left alone: your party skipped this match\./.test(await log()), true);
  await shot('3-dodge-after-party-skip');

  await press('#next');
  await until(`!!document.querySelector('#room .dmq-reminder')`);
  await sleep(500);
  expect('next match: armed again, in room 2', `${await note() === ARMED} ${await run('location.pathname.includes("1-preview-0002")')}`, 'true true');
  await press('[data-relay="no"]');
  await press('[data-state="cancelled"]');
  await until(`document.getElementById('room').innerText.includes('Searching')`, 5000);
  expect('relay not answering: Play is still pressed, after the one-second wait', /not answering\. It waits one second at most\. \/\/ Don’t Miss Queue pressed Play (2\d\d|3\d\d) ms after FACEIT made it usable/.test(await log()), true);

  await press('#next');
  await until(`!!document.querySelector('#room .dmq-reminder')`);
  await press('[data-party="no"]');
  await until(`!!document.querySelector('#room .dmq-reminder') && document.querySelector('[data-party="no"]').getAttribute('aria-pressed') === 'true'`);
  await sleep(700);
  expect('alone: the party button is switched off', await run(`document.getElementById('friend-skips').disabled`), true);
  await press('#room .dmq-reminder-action');
  await sleep(300);
  await press('#room .dmq-reminder-action');
  await sleep(2600);
  expect('alone: the relay was never contacted', await run('preview.lastCode'), null);
  await press('[data-state="cancelled"]');
  await until(`document.getElementById('room').innerText.includes('Searching')`, 4000);
  expect('alone: Play is pressed the moment it is usable', /Don’t Miss Queue pressed Play \d{1,2} ms after FACEIT made it usable/.test(await log()), true);

  await press('[data-party="yes"]');
  await sleep(800);
  await press('#reset');
  await until(`!!document.querySelector('#room .dmq-reminder')`);
  await sleep(400);
  expect('start over: room 1, the small note, in a party, popup as installed', `${await run('location.pathname.includes("1-preview-0001")')} ${await note() === SMALL} ${await run('preview.inParty')} ${await run(`document.getElementById('real-popup').contentDocument.getElementById('reminder-size-small').checked`)} ${await warningIn('#real-popup')}`, 'true true true true not shown, frame 187px');
  expect('errors on the page', chrome.errors().join('; '), '');
} catch (error) {
  failed += 1;
  console.log('STOPPED:', error.stack ?? error.message);
} finally {
  chrome.kill();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
