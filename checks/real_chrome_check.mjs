// Loads the extension folder into a real (headless) Chrome as an unpacked
// extension, then checks the popup and the background script working together.
// Usage: node real_chrome_check.mjs <extension folder>
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(process.argv[2]);
const manifestVersion = JSON.parse(readFileSync(path.join(extension, 'manifest.json'), 'utf8')).version;
const out = path.join(here, 'output', 'real-check');
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'real-check-'))}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const [toChrome, fromChrome] = [chrome.stdio[3], chrome.stdio[4]];

let nextId = 0;
const waiting = new Map();
const events = [];
let buffer = '';
fromChrome.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let end;
  while ((end = buffer.indexOf('\0')) !== -1) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
    else if (message.method) events.push(message);
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId += 1;
  waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  toChrome.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
});
const evaluate = async (sessionId, expression) => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (reply.exceptionDetails) throw new Error(`in page: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`);
  return reply.result.value;
};

let failed = 0;
function expect(what, actual, wanted) {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${actual}${ok ? '' : ` (wanted ${wanted})`}`);
}

try {
  const version = await send('Browser.getVersion');
  console.log('     browser:', version.product);
  const { id } = await send('Extensions.loadUnpacked', { path: extension });
  console.log('     loaded as extension', id);
  await sleep(1500);

  // ------------------------------------------------ the background script
  const findWorker = async () => (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
  let worker = await findWorker();
  expect('background script is running', worker?.url, `chrome-extension://${id}/background/service-worker.js`);
  const { sessionId: bg } = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
  await send('Runtime.enable', {}, bg);
  const tooltip = (session = bg) => evaluate(session, 'chrome.action.getTitle({})');
  const saved = () => evaluate(bg, 'chrome.storage.local.get().then((s) => JSON.stringify(s))');
  expect('fresh install: tooltip', await tooltip(), "Don't Miss Queue: on");
  expect('grey icons can be set', await evaluate(bg, `chrome.action.setIcon({ path: TOOLBAR_ICONS.off }).then(() => 'yes', (e) => 'no: ' + e.message)`), 'yes');
  expect('orange icons can be set', await evaluate(bg, `chrome.action.setIcon({ path: TOOLBAR_ICONS.on }).then(() => 'yes', (e) => 'no: ' + e.message)`), 'yes');

  // ------------------------------------------------------------ the popup
  const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${id}/popup/popup.html` });
  const { sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 300, height: 300, deviceScaleFactor: 2, mobile: false }, page);
  await send('Runtime.enable', {}, page);
  await send('Page.enable', {}, page);
  await sleep(900);

  /** One line saying how each choice looks: which is in force (*), colour, underline, arrowhead. */
  const face = () => evaluate(page, `(() => {
    const say = (id) => {
      const input = document.getElementById(id), word = input.nextElementSibling, cs = getComputedStyle(word);
      const colour = { 'rgb(255, 75, 0)': 'orange', 'rgb(241, 241, 241)': 'white', 'rgb(167, 167, 167)': 'grey' }[cs.color] ?? cs.color;
      return word.textContent + (input.checked ? '*' : '') + ' ' + colour + (cs.textDecorationLine === 'underline' ? ' underlined' : '') + (['::before', '::after'].some((p) => getComputedStyle(word, p).content !== 'none' && getComputedStyle(word, p).visibility === 'visible') ? ' [blob]' : '');
    };
    return say('auto-requeue-on') + ' / ' + say('auto-requeue-off') + (getComputedStyle(document.querySelector('.choices')).visibility === 'visible' ? '' : ' (hidden)');
  })()`);
  /** The same for the second setting, the size of the match room note. */
  const sizes = () => evaluate(page, `(() => {
    const say = (id) => {
      const input = document.getElementById(id), word = input.nextElementSibling, cs = getComputedStyle(word);
      const colour = { 'rgb(255, 75, 0)': 'orange', 'rgb(241, 241, 241)': 'white', 'rgb(167, 167, 167)': 'grey' }[cs.color] ?? cs.color;
      return word.textContent + (input.checked ? '*' : '') + ' ' + colour + (cs.textDecorationLine === 'underline' ? ' underlined' : '') + (getComputedStyle(word, '::after').visibility === 'visible' ? ' [blob]' : '');
    };
    return ['reminder-size-full', 'reminder-size-small', 'reminder-size-hidden'].map(say).join(' / ');
  })()`);
  /** The warning line under the sizes: 'not shown', or how it is set when it is on the page. */
  const warning = () => evaluate(page, `(() => {
    const w = document.getElementById('hidden-warning'), cs = getComputedStyle(w), b = w.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility !== 'visible') return 'not shown';
    const colour = { 'rgb(167, 167, 167)': 'grey' }[cs.color] ?? cs.color;
    return 'shown | ' + w.textContent + ' | ' + cs.fontFamily.split(',')[0] + ' ' + cs.fontSize + ' ' + colour + ' | x ' + Math.round(b.left) + ', ' + (b.height <= 14.5 ? 'one line' : Math.round(b.height) + 'px tall') + ', ' + (b.right <= 282 && b.bottom <= document.body.getBoundingClientRect().height ? 'inside the popup' : 'OUTSIDE');
  })()`);
  const WARNING = 'shown | You can’t skip the requeue for a dodge you want. | Cooper 11px grey | x 18, one line, inside the popup';
  /** Where everything above the warning sits, to show that none of it moves. */
  const above = () => evaluate(page, `[...document.querySelectorAll('.wordmark, .label, .word, .slash, .version')].map((el) => { const b = el.getBoundingClientRect(); return Math.round(b.left * 10) / 10 + ',' + Math.round(b.top * 10) / 10; }).join(' ')`);
  const middleOf = (inputId) => evaluate(page, `(() => { const b = document.getElementById('${inputId}').nextElementSibling.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  /** How "Don't" in the name looks. */
  const name = () => evaluate(page, `(() => {
    const title = document.querySelector('.wordmark'), dont = title.querySelector('.dont'), cs = getComputedStyle(dont);
    const colour = { 'rgb(255, 75, 0)': 'orange', 'rgb(241, 241, 241)': 'white', 'rgb(93, 93, 93)': 'faint' }[cs.color] ?? cs.color;
    const rest = { 'rgb(241, 241, 241)': 'white' }[getComputedStyle(title).color] ?? getComputedStyle(title).color;
    return 'Don’t ' + colour + (cs.textDecorationLine === 'line-through' ? ' crossed' : '') + ', rest ' + rest + (getComputedStyle(title).visibility === 'visible' ? '' : ' (hidden)');
  })()`);
  const layout = () => evaluate(page, `(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 10) / 10); };
    const on = document.getElementById('auto-requeue-on').nextElementSibling, off = document.getElementById('auto-requeue-off').nextElementSibling;
    const [a, b] = [...document.querySelectorAll('.choice')].map(r), slash = r(document.querySelector('.slash'));
    const centre = (el) => { const x = el.getBoundingClientRect(); return Math.round((x.left + x.right) / 2 * 10) / 10; };
    const label = document.querySelector('.label'), title = document.querySelector('.wordmark'), v = document.getElementById('version');
    return {
      body: r(document.body).join(' '), on: a.join(' '), off: b.join(' '), slash: slash.join(' '),
      onCentre: centre(on), offCentre: centre(off), slashCentre: centre(document.querySelector('.slash')),
      label: label.textContent + ' | ' + getComputedStyle(label).fontFamily.split(',')[0] + ' ' + getComputedStyle(label).fontSize + ' ' + getComputedStyle(label).textTransform + ' | x ' + r(label)[0],
      title: title.textContent + ' | ' + getComputedStyle(title).fontFamily.split(',')[0] + ' ' + getComputedStyle(title).fontSize + ' | x ' + r(title)[0],
      words: getComputedStyle(on).fontFamily.split(',')[0] + ' ' + getComputedStyle(on).fontSize,
      version: v.textContent + ' | ' + getComputedStyle(v).fontFamily.split(',')[0] + ' ' + getComputedStyle(v).fontSize + ' | ' + v.href,
      focus: document.activeElement.id, fonts: document.fonts.check('500 22px Cooper') + ' ' + document.fonts.check('11px "Courier Prime Sans"'),
      group: document.querySelector('.setting').getAttribute('role') + ' "' + document.getElementById(document.querySelector('.setting').getAttribute('aria-labelledby')).textContent + '"',
      still: [getComputedStyle(on).transitionDuration, getComputedStyle(on).animationName, getComputedStyle(on).transform, getComputedStyle(document.querySelector('.choice')).cursor].join(' '),
    };
  })()`);
  const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 300, height: 200, scale: 1 } }, page); writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64')); };
  const move = ([x, y]) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page);
  const press = async ([x, y]) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, page);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, page);
    await sleep(350);
  };
  const key = async (name, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, modifiers }, page);
    await sleep(250);
  };

  const l = await layout();
  console.log('     popup:', l.body, '| On half:', l.on, '| slash:', l.slash, '| Off half:', l.off);
  expect('fonts loaded', l.fonts, 'true true');
  expect('opens with On in force, underlined and orange', await face(), 'On* orange underlined / Off grey');
  expect('opens with Small as the note size, though nothing has been saved', `${await sizes()} ${await saved()}`, 'Full grey / Small* white underlined / Hidden grey {}');
  expect('title', l.title, 'Don’t Miss Queue | Cooper 17px | x 18');
  expect('on: Don’t in the name is orange', await name(), 'Don’t orange, rest white');
  expect('label, lined up with the title', l.label, 'Auto requeue | "Courier Prime Sans" 11px uppercase | x 18');
  expect('choices', l.words, 'Cooper 22px');
  expect('the two halves meet the popup’s edges', `${l.on.split(' ')[0]} to ${Math.round(Number(l.off.split(' ')[0]) + Number(l.off.split(' ')[2]))}`, '0 to 300');
  expect('On, slash, Off are evenly spaced about the middle', `${l.onCentre} ${l.slashCentre} ${l.offCentre}`, `${Math.round((300 - l.offCentre) * 10) / 10} 150 ${l.offCentre}`);
  expect('read out as', l.group, 'radiogroup "Auto requeue"');
  expect('version', l.version, `v${manifestVersion} | "Courier Prime Sans" 12px | https://chromewebstore.google.com/detail/${id}`);
  expect('keyboard starts on the choice in force', l.focus, 'auto-requeue-on');
  expect('no animation, nothing moves, hand cursor', l.still, '0s none none pointer');
  await shot('1-on');

  const [, by, , bh] = l.off.split(' ').map(Number);
  const ON_SIDE = [12, by + bh - 4], OFF_SIDE = [292, by + 4], OUTSIDE = [150, 280], TITLE = [60, 26], LABEL = [50, by - 8];
  await move(ON_SIDE);
  const blob = (id) => evaluate(page, `(() => { const a = getComputedStyle(document.getElementById('${id}').nextElementSibling, '::after'); return a.backgroundColor + (a.maskImage.includes('blob.svg') ? ' shaped' : ' NOT SHAPED'); })()`);
  expect('pointing at the far corner of On’s half: blob behind On, colours unchanged', await face(), 'On* orange underlined [blob] / Off grey');
  expect('behind On while On is in force, the blob is the same grey', await blob('auto-requeue-on'), 'rgb(46, 46, 46) shaped');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: ON_SIDE[0], y: ON_SIDE[1], button: 'left', clickCount: 1 }, page);
  expect('button down on it: the darker grey', await blob('auto-requeue-on'), 'rgb(35, 35, 35) shaped');
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ON_SIDE[0], y: ON_SIDE[1], button: 'left', clickCount: 1 }, page);
  await sleep(250);
  expect('button up: nothing changed, the usual grey again', `${await face()} | ${await blob('auto-requeue-on')}`, 'On* orange underlined [blob] / Off grey | rgb(46, 46, 46) shaped');
  expect('no orange blob anywhere in the stylesheet', await evaluate(page, `fetch('popup.css').then((r) => r.text()).then((t) => /blob-on|4d200e|361b0f/.test(t))`), false);
  expect('its shape file loads', await evaluate(page, `fetch('blob.svg').then((r) => r.ok + ' ' + r.headers.get('content-type'))`), 'true image/svg+xml');
  expect('the blobs fit inside the popup', await evaluate(page, `(() => { const H = document.body.getBoundingClientRect().height; return [...document.querySelectorAll('.word')].map((w) => { const b = w.getBoundingClientRect(); return b.left - 17 >= 0 && b.right + 17 <= 300 && b.top - 7 >= 0 && b.bottom + 9 <= H; }).join(' '); })()`), 'true true true true true');
  await move(OFF_SIDE);
  expect('pointing at Off’s half: the blob moves to Off, nothing else changes', await face(), 'On* orange underlined / Off grey [blob]');
  expect('behind a choice that is not in force, the blob is grey', await blob('auto-requeue-off'), 'rgb(46, 46, 46) shaped');
  await shot('2-on-pointing-at-off');
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: OFF_SIDE[0], y: OFF_SIDE[1], button: 'left', clickCount: 1 }, page);
  expect('button down on Off: the blob goes darker', await blob('auto-requeue-off'), 'rgb(35, 35, 35) shaped');
  expect('…and nothing is picked yet', await face(), 'On* orange underlined / Off grey [blob]');
  await shot('2b-on-pressing-off');
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: OFF_SIDE[0], y: OFF_SIDE[1], button: 'left', clickCount: 1 }, page);
  await sleep(350);
  expect('button up: Off in force, underlined and white, blob back to its usual grey', `${await face()} | ${await blob('auto-requeue-off')}`, 'On grey / Off* white underlined [blob] | rgb(46, 46, 46) shaped');
  expect('saved', await saved(), '{"autoRequeue":false}');
  expect('toolbar tooltip followed', await tooltip(), "Don't Miss Queue: off");
  expect('off: Don’t in the name is crossed out and faint', await name(), 'Don’t faint crossed, rest white');
  expect('…and the name has not changed size or place', (await layout()).title, l.title);
  await shot('3-off-pointing-at-off');
  await press(OFF_SIDE);
  expect('press Off again: nothing changes', `${await face()} ${await saved()}`, 'On grey / Off* white underlined [blob] {"autoRequeue":false}');
  expect('behind Off while Off is in force, the blob stays grey', await blob('auto-requeue-off'), 'rgb(46, 46, 46) shaped');
  await move(ON_SIDE);
  expect('behind On while Off is in force, the blob is grey', `${await face()} | ${await blob('auto-requeue-on')}`, 'On grey [blob] / Off* white underlined | rgb(46, 46, 46) shaped');
  await shot('3b-off-pointing-at-on');
  await move(OUTSIDE);
  expect('pointer leaves: no blob', await face(), 'On grey / Off* white underlined');
  expect('popup is the same size on and off', (await layout()).body, l.body);
  await shot('4-off');
  await press(TITLE); await press(LABEL);
  expect('pressing the title or the label does nothing', `${await face()} ${await saved()}`, 'On grey / Off* white underlined {"autoRequeue":false}');
  await press(ON_SIDE);
  expect('back on: Don’t in the name is orange again', (await press(ON_SIDE), await name()), 'Don’t orange, rest white');
  expect('press On: On in force, on the same grey blob', `${await face()} | ${await blob('auto-requeue-on')}`, 'On* orange underlined [blob] / Off grey | rgb(46, 46, 46) shaped');
  await shot('3c-on-pointing-at-on');
  expect('saved', await saved(), '{"autoRequeue":true}');
  expect('toolbar tooltip followed', await tooltip(), "Don't Miss Queue: on");
  await press(OFF_SIDE);
  await move(OUTSIDE);

  // ------------------------------------------- the second setting: note size
  const row2 = await evaluate(page, `(() => {
    const setting = document.querySelectorAll('.setting')[1], label = setting.querySelector('.label'), cs = getComputedStyle(label);
    const first = document.querySelector('.label'), fcs = getComputedStyle(first);
    const words = [...setting.querySelectorAll('.word')].map((w) => getComputedStyle(w).fontFamily.split(',')[0] + ' ' + getComputedStyle(w).fontSize);
    const choices = [...setting.querySelectorAll('.choice')].map((c) => c.getBoundingClientRect());
    const gaps = [...setting.querySelectorAll('.word')].map((w) => w.getBoundingClientRect());
    return {
      label: label.textContent + ' | ' + cs.fontFamily.split(',')[0] + ' ' + cs.fontSize + ' ' + cs.textTransform + ' | x ' + Math.round(label.getBoundingClientRect().left),
      sameAsFirstLabel: [cs.fontFamily, cs.fontSize, cs.letterSpacing, cs.color].join() === [fcs.fontFamily, fcs.fontSize, fcs.letterSpacing, fcs.color].join(),
      words: [...new Set(words)].join(),
      group: setting.getAttribute('role') + ' "' + document.getElementById(setting.getAttribute('aria-labelledby')).textContent + '"',
      edges: Math.round(choices[0].left) + ' to ' + Math.round(choices[2].right),
      evenGaps: Math.abs((gaps[1].left - gaps[0].right) - (gaps[2].left - gaps[1].right)) < 1,
      blobsFit: [...setting.querySelectorAll('.choice')].map((c) => { const w = c.querySelector('.word').getBoundingClientRect(), b = c.getBoundingClientRect(); return w.left - 17 >= b.left && w.right + 17 <= b.right; }).join(' '),
    };
  })()`);
  expect('note size: label, lined up with the first one', row2.label, 'Match room note | "Courier Prime Sans" 11px uppercase | x 18');
  expect('note size: label set like the first setting’s', row2.sameAsFirstLabel, true);
  expect('note size: choices set like the first setting’s', row2.words, 'Cooper 22px');
  expect('note size: read out as', row2.group, 'radiogroup "Match room note"');
  expect('note size: the three choices reach the popup’s edges', row2.edges, '0 to 300');
  expect('note size: the gaps between the words are equal', row2.evenGaps, true);
  expect('note size: each blob fits inside its own choice', row2.blobsFit, 'true true true');
  expect('note size: Small in force as installed, underlined and white', await sizes(), 'Full grey / Small* white underlined / Hidden grey');
  expect('warning: not on the page while Small is in force', await warning(), 'not shown');
  expect('warning: read out with the Hidden choice', await evaluate(page, `document.getElementById('reminder-size-hidden').getAttribute('aria-describedby')`), 'hidden-warning');
  const sizeBefore = (await layout()).body;
  const placesBefore = await above();
  expect('popup size without the warning', sizeBefore, '0 0 300 186');
  await move(await middleOf('reminder-size-hidden'));
  expect('note size: pointing at Hidden puts the grey blob behind it, and no warning yet', `${await sizes()} | ${await blob('reminder-size-hidden')} | ${await warning()}`, 'Full grey / Small* white underlined / Hidden grey [blob] | rgb(46, 46, 46) shaped | not shown');
  await shot('6-pointing-at-hidden');
  const full = await middleOf('reminder-size-full');
  await move(full);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: full[0], y: full[1], button: 'left', clickCount: 1 }, page);
  expect('note size: button down on Full, the blob goes darker and nothing is picked yet', `${await sizes()} | ${await blob('reminder-size-full')}`, 'Full grey [blob] / Small* white underlined / Hidden grey | rgb(35, 35, 35) shaped');
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: full[0], y: full[1], button: 'left', clickCount: 1 }, page);
  await sleep(350);
  expect('note size: button up, Full in force', await sizes(), 'Full* white underlined [blob] / Small grey / Hidden grey');
  expect('note size: saved', await saved(), '{"autoRequeue":false,"reminderSize":"full"}');
  expect('note size: the first setting and the name are untouched', `${await face()} | ${await name()}`, 'On grey / Off* white underlined | Don’t faint crossed, rest white');
  expect('note size: Full and Small leave the popup the same size', `${(await layout()).body} ${await warning()}`, `${sizeBefore} not shown`);

  await press(await middleOf('reminder-size-hidden'));
  expect('note size: Hidden in force', `${await sizes()} ${await saved()}`, 'Full grey / Small grey / Hidden* white underlined [blob] {"autoRequeue":false,"reminderSize":"hidden"}');
  expect('warning: there the moment Hidden is picked, one very small line under the sizes', await warning(), WARNING);
  expect('warning: the popup grew by that one line', (await layout()).body, '0 0 300 200');
  expect('warning: nothing above it moved', await above(), placesBefore);
  expect('warning: it sits under the row and clear of the blob', await evaluate(page, `(() => { const w = document.getElementById('hidden-warning').getBoundingClientRect(), word = document.getElementById('reminder-size-hidden').nextElementSibling.getBoundingClientRect(); return w.top >= word.bottom + 9 - 0.5 && w.top - word.bottom < 16; })()`), true);
  await move(OUTSIDE);
  expect('note size: pointer leaves, no blob', await sizes(), 'Full grey / Small grey / Hidden* white underlined');
  await shot('7-off-and-hidden');
  expect('note size: nothing in the second row is animated or moves', await evaluate(page, `(() => { const w = document.getElementById('reminder-size-hidden').nextElementSibling, cs = getComputedStyle(w), ws = getComputedStyle(document.getElementById('hidden-warning')); return [cs.transitionDuration, cs.animationName, cs.transform, ws.transitionDuration, ws.animationName].join(' '); })()`), '0s none none 0s none');
  expect('note size: the toolbar tooltip only follows auto requeue', await tooltip(), "Don't Miss Queue: off");
  await send('Page.reload', {}, page);
  await sleep(900);
  expect('note size: reopened as saved', `${await face()} | ${await sizes()}`, 'On grey / Off* white underlined | Full grey / Small grey / Hidden* white underlined');
  expect('warning: there when the popup is reopened with Hidden saved', `${await warning() === WARNING} ${(await layout()).body}`, 'true 0 0 300 200');
  await press(await middleOf('reminder-size-small'));
  await move(OUTSIDE);
  expect('warning: gone once Small is picked, and the popup is its first size again', `${await warning()} | ${(await layout()).body} | ${await sizes()}`, `not shown | ${sizeBefore} | Full grey / Small* white underlined / Hidden grey`);
  expect('…with everything where it was', await above(), placesBefore);
  await press(await middleOf('reminder-size-full'));
  await move(OUTSIDE);
  expect('note size: Full picked', `${await sizes()} ${await saved()}`, 'Full* white underlined / Small grey / Hidden grey {"autoRequeue":false,"reminderSize":"full"}');

  // Reopen the popup: it must come up as saved (Off), never showing anything else first.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__seen = [];
    new MutationObserver(() => {
      const on = document.getElementById('auto-requeue-on'), off = document.getElementById('auto-requeue-off');
      const title = document.querySelector('.wordmark');
      const styled = getComputedStyle(document.body).width === '300px';
      if (on && off && title && styled) window.__seen.push((on.checked ? 'on' : off.checked ? 'off' : 'neither') + (document.body.classList.contains('ready') ? ' shown' : ' hidden') + '/name ' + getComputedStyle(title).visibility);
    }).observe(document, { subtree: true, childList: true, attributes: true });` }, page);
  await send('Page.reload', {}, page);
  await sleep(900);
  expect('reopened: Off in force', await face(), 'On grey / Off* white underlined');
  const seen = [...new Set(await evaluate(page, 'window.__seen'))].join(' > ');
  console.log('     states while opening:', seen);
  expect('never shown as On or as neither while opening', /(on|neither) shown/.test(seen), false);
  expect('the name is hidden until the setting is known, then shown as off', `${/(neither|on)[^>]*name visible/.test(seen)} ${await name()}`, 'false Don’t faint crossed, rest white');
  expect('keyboard starts on the choice in force', (await layout()).focus, 'auto-requeue-off');

  // Keyboard. Arrow keys switch; Tab shows where the keyboard is, then moves to the version link.
  await key('ArrowLeft', 37);
  expect('Left arrow: On in force, and the blob shows where the keyboard is', await face(), 'On* orange underlined [blob] / Off grey');
  expect('…and the name follows', await name(), 'Don’t orange, rest white');
  expect('saved', await saved(), '{"autoRequeue":true,"reminderSize":"full"}');
  expect('toolbar tooltip followed', await tooltip(), "Don't Miss Queue: on");
  await shot('5-on-by-keyboard');
  await key('ArrowRight', 39);
  expect('Right arrow: Off in force', await face(), 'On grey / Off* white underlined [blob]');
  await send('Page.reload', {}, page);
  await sleep(900);
  expect('reopened: as saved, no blob before a key is used', await face(), 'On grey / Off* white underlined');
  await key('Tab', 9);
  expect('first Tab: stays on the choice in force and shows it', `${await face()} | ${(await layout()).focus}`, 'On grey / Off* white underlined [blob] | auto-requeue-off');
  await key('Tab', 9);
  expect('second Tab: the note size in force, with the blob', `${await face()} | ${await sizes()} | ${(await layout()).focus}`, 'On grey / Off* white underlined | Full* white underlined [blob] / Small grey / Hidden grey | reminder-size-full');
  await key('ArrowRight', 39);
  expect('Right arrow there: Small in force', `${await sizes()} ${await saved()}`, 'Full grey / Small* white underlined [blob] / Hidden grey {"autoRequeue":false,"reminderSize":"small"}');
  await key('ArrowRight', 39);
  await key('ArrowRight', 39);
  expect('two more: round past Hidden to Full again', `${await sizes()} ${await saved()}`, 'Full* white underlined [blob] / Small grey / Hidden grey {"autoRequeue":false,"reminderSize":"full"}');
  expect('…and the first setting was left alone', await face(), 'On grey / Off* white underlined');
  await key('Tab', 9);
  expect('third Tab: the version link, underlined', await evaluate(page, `document.activeElement.id + ' ' + getComputedStyle(document.getElementById('version')).textDecorationLine`), 'version underline');
  expect('…and no blob on the choices', `${await face()} | ${await sizes()}`, 'On grey / Off* white underlined | Full* white underlined / Small grey / Hidden grey');
  await key('Tab', 9, 8);
  expect('Shift+Tab: back on the note size in force', `${await sizes()} | ${(await layout()).focus}`, 'Full* white underlined [blob] / Small grey / Hidden grey | reminder-size-full');
  await key('Tab', 9, 8);
  expect('Shift+Tab again: back on auto requeue', `${await face()} | ${(await layout()).focus}`, 'On grey / Off* white underlined [blob] | auto-requeue-off');

  // The version number is the store link: it opens a tab and leaves the setting alone.
  const box = await evaluate(page, `(() => { const b = document.getElementById('version').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  await move(box);
  expect('pointing at the version: hand cursor', await evaluate(page, `getComputedStyle(document.getElementById('version')).cursor`), 'pointer');
  const before = (await send('Target.getTargets')).targetInfos.map((t) => t.targetId);
  await press(box);
  await sleep(2200);
  const opened = (await send('Target.getTargets')).targetInfos.filter((t) => !before.includes(t.targetId) && t.type === 'page');
  expect('click on the version: tabs opened', opened.length, 1);
  expect('…to the store page for this extension', String(opened[0]?.url).startsWith(`https://chromewebstore.google.com/detail/${id}`), true);
  for (const t of opened) await send('Target.closeTarget', { targetId: t.targetId });
  expect('…and the setting was left alone', await saved(), '{"autoRequeue":false,"reminderSize":"full"}');

  // The background script after a restart of its own (as when the browser wakes it).
  await send('Target.closeTarget', { targetId: worker.targetId }).catch(() => {});
  await sleep(600);
  await evaluate(page, `chrome.storage.local.set({ skippedMatchId: '1-test' })`); // any change to the settings wakes it
  await sleep(1200);
  worker = await findWorker();
  expect('background script woke again', Boolean(worker), true);
  const { sessionId: bg2 } = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
  expect('after waking: tooltip still says off', await tooltip(bg2), "Don't Miss Queue: off");

  const errors = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
  expect('errors in the popup or the background script', errors.join('; '), '');
} catch (error) {
  failed += 1;
  console.log('STOPPED:', error.message);
} finally {
  chrome.kill();
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
