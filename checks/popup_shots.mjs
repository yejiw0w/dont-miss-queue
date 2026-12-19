// Loads the extension into a real Chrome, opens its popup and takes pictures
// of it in a few states, with measurements.
// Usage: node popup_shots.mjs <extension folder> <output folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launchChrome, sleep } from './cdp.mjs';

const extension = path.resolve(process.argv[2]);
const out = path.resolve(process.argv[3]);
mkdirSync(out, { recursive: true });
const chrome = await launchChrome();
try {
  const { id } = await chrome.send('Extensions.loadUnpacked', { path: extension });
  await sleep(1200);
  const { sessionId: page } = await chrome.openPage(`chrome-extension://${id}/popup/popup.html`, { width: 300, height: 260, scale: 2 });
  await sleep(900);
  const height = await chrome.evaluate(page, 'Math.ceil(document.body.getBoundingClientRect().height)');
  const shot = async (name) => {
    const { data } = await chrome.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 300, height, scale: 1 } }, page);
    writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const measure = () => chrome.evaluate(page, `JSON.stringify({
    body: [document.body.getBoundingClientRect().width, document.body.getBoundingClientRect().height],
    rows: [...document.querySelectorAll('.setting')].map((s) => ({
      label: s.querySelector('.label').textContent + ' @y' + Math.round(s.querySelector('.label').getBoundingClientRect().top),
      choices: [...s.querySelectorAll('.choice')].map((c) => { const w = c.querySelector('.word').getBoundingClientRect(), b = c.getBoundingClientRect(); return { word: c.textContent.trim(), wordBox: [w.left, w.right, w.width].map((n) => Math.round(n * 10) / 10), choiceBox: [b.left, b.right].map((n) => Math.round(n * 10) / 10), blobFits: w.left - 17 >= b.left - 0.01 && w.right + 17 <= b.right + 0.01, checked: c.querySelector('input').checked }; }),
      slashes: [...s.querySelectorAll('.slash')].map((x) => Math.round((x.getBoundingClientRect().left + x.getBoundingClientRect().right) / 2 * 10) / 10),
    })),
  }, null, 1)`);
  const centreOf = (inputId) => chrome.evaluate(page, `(() => { const b = document.getElementById('${inputId}').nextElementSibling.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  const move = ([x, y]) => chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, page);
  const press = async ([x, y]) => {
    await move([x, y]);
    await chrome.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, page);
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, page);
    await sleep(300);
  };

  console.log(await measure());
  await shot('1-as-installed');
  await move(await centreOf('reminder-size-hidden'));
  await shot('2-pointing-at-hidden');
  await press(await centreOf('reminder-size-small'));
  await move([150, height + 40]);
  await shot('3-small-picked');
  await press(await centreOf('reminder-size-hidden'));
  await shot('4-hidden-picked-pointer-on-it');
  await press(await centreOf('auto-requeue-off'));
  await move([150, height + 40]);
  await shot('5-off-and-hidden');
  console.log('saved:', await chrome.evaluate(page, 'chrome.storage.local.get().then((s) => JSON.stringify(s))'));
  console.log('errors:', chrome.errors().join('; ') || 'none');
} finally {
  chrome.kill();
}
