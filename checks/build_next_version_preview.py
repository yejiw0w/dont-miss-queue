"""Builds a live preview of what is new in the next version of Don't Miss Queue:
party skips, and the size of the note in the match room.

The pages load the extension's own match-room files straight from the
extension folder, and the popup shown on them is the extension's own popup, so
the note, its button, the popup and every decision are the real code. The
stand-ins are FACEIT's match room, FACEIT's answers about who is in the match,
the browser's extension storage, and the relay.

Each page sits at .../room/<match id>/index.html, because the extension reads
the match id from the address the same way it does on faceit.com.

Usage: python3 build_next_version_preview.py <extension folder> <output folder>
"""
import base64
import html
import json
import pathlib
import re
import sys

EXT = pathlib.Path(sys.argv[1]).resolve()
OUT = pathlib.Path(sys.argv[2]).resolve()
ROOMS = 8

manifest = json.loads((EXT / "manifest.json").read_text())
version = manifest["version"]


def ext_url(relative):
    path = EXT / relative
    assert path.is_file(), f"missing {path}"
    return path.as_uri()


def data_uri(path, mime):
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def popup_css():
    css = (EXT / "popup" / "popup.css").read_text()
    css = css.replace('url("../fonts/Cooper-Medium.woff2")', f'url("{data_uri(EXT / "fonts" / "Cooper-Medium.woff2", "font/woff2")}")')
    css = css.replace('url("../fonts/Courier-Prime-Sans.ttf")', f'url("{data_uri(EXT / "fonts" / "Courier-Prime-Sans.ttf", "font/ttf")}")')
    css = css.replace('url("blob.svg")', f'url("{data_uri(EXT / "popup" / "blob.svg", "image/svg+xml")}")')
    assert "../fonts/" not in css and 'url("blob.svg")' not in css
    return css


def real_popup():
    """The extension's own popup as one document. Its storage is this page's stand-in."""
    page = (EXT / "popup" / "popup.html").read_text()
    shim = f"""<script>
      window.browser = {{
        storage: parent.browser.storage,
        runtime: {{ id: 'preview', getURL: () => 'chrome-extension://preview/', getManifest: () => ({{ version: {json.dumps(version)} }}) }},
      }};
    </script>"""
    after = "<script>document.getElementById('version').removeAttribute('href');</script>"  # no store page to open from here
    swaps = [
        ('<link rel="stylesheet" href="popup.css">', f"<style>{popup_css()}</style>"),
        ('<script src="../shared/settings.js"></script>', shim + "<script>" + (EXT / "shared" / "settings.js").read_text() + "</script>"),
        ('<script src="popup.js"></script>', "<script>" + (EXT / "popup" / "popup.js").read_text() + "</script>" + after),
    ]
    for old, new in swaps:
        assert old in page, old
        page = page.replace(old, new)
    return page


def frame(document, title, extra=""):
    return f'<iframe class="popup" title="{title}" {extra} srcdoc="{html.escape(document, quote=True)}"></iframe>'


PAGE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Next version preview: Don't Miss Queue</title>
<style>
  html { background: #0b0b0b; color: #f1f1f1; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  body { margin: 0 auto; padding: 36px 32px 72px; max-width: 1040px; }
  h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.25; }
  h2 { margin: 0 0 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: #a7a7a7; }
  h2 span { letter-spacing: 0; text-transform: none; font-weight: 400; color: #6f6f6f; }
  h3 { margin: 0 0 4px; font-size: 15px; }
  p { margin: 0; }
  code { font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; color: #d0d0d0; }
  .lede { max-width: 760px; color: #a7a7a7; }
  .lede b { color: #f1f1f1; font-weight: 600; }
  main { display: grid; grid-template-columns: 401px 1fr; gap: 36px; margin-top: 30px; align-items: start; }

  /* The stand-in for FACEIT's match room. */
  .frame { box-sizing: border-box; width: 401px; min-height: 300px; padding: 28px; border: 1px solid #2a2a2a; border-radius: 10px; background: #121212; }
  .connect { text-align: center; }
  .connect h6 { margin: 0 0 8px; font: 600 16px/1.25 system-ui, sans-serif; color: #e4e4e4; }
  .connect h5 { margin: 0 0 24px; font: 700 22px/1.25 system-ui, sans-serif; color: #ff4b00; font-variant-numeric: tabular-nums; }
  .row-title { margin: 0 0 8px; font-weight: 600; text-align: left; }
  .row { display: flex; align-items: center; height: 48px; padding: 0 14px; border-radius: 4px; background: #1d1d1d; color: #d0d0d0; font-weight: 600; text-align: left; }
  .cancelled { padding: 20px; border-radius: 4px; background: #1d1d1d; text-align: center; }
  .cancelled-title { margin-bottom: 6px; font-size: 16px; font-weight: 700; }
  .cancelled p { margin-bottom: 16px; color: #a7a7a7; }
  .play { box-sizing: border-box; width: 100%; height: 40px; border: 0; border-radius: 4px; background: #ff4b00; color: #f1f1f1; font: 700 14px/1 system-ui, sans-serif; letter-spacing: 0.03em; text-transform: uppercase; cursor: pointer; }
  .play:disabled { background: #383838; color: #6f6f6f; cursor: default; }
  .elsewhere { padding: 56px 0; text-align: center; color: #a7a7a7; }
  .elsewhere b { display: block; margin-bottom: 4px; color: #f1f1f1; font-size: 16px; }
  .standin-note { margin-top: 10px; color: #6f6f6f; font-size: 12px; }

  iframe.popup { display: block; width: 300px; height: 187px; border: 1px solid #2a2a2a; border-radius: 8px; background: #121212; }

  /* This page's own controls. Nothing here is part of the extension. */
  .panel > section { margin-bottom: 24px; }
  .seg { display: flex; flex-wrap: wrap; gap: 8px; }
  .ctl { height: 32px; padding: 0 12px; border: 1px solid #383838; border-radius: 4px; background: transparent; color: #d0d0d0; font: 600 13px/1 system-ui, sans-serif; cursor: pointer; }
  .ctl:hover { background: #1d1d1d; }
  .ctl[aria-pressed="true"] { border-color: #f1f1f1; background: #f1f1f1; color: #121212; }
  .ctl:disabled { border-color: #2a2a2a; color: #5d5d5d; cursor: default; background: transparent; }
  .hint { margin-top: 8px; color: #6f6f6f; font-size: 12px; }
  .two-up { display: grid; grid-template-columns: 300px 1fr; gap: 24px; align-items: start; }
  #log { margin: 0; padding: 0; list-style: none; min-height: 150px; }
  #log li { padding: 5px 0 5px 14px; border-left: 2px solid #2a2a2a; color: #a7a7a7; }
  #log li:last-child { border-left-color: #ff4b00; color: #f1f1f1; }
  #log li.ext b { color: #ff4b00; font-weight: 600; }

  .block { margin-top: 48px; }
  .block > p.about { max-width: 760px; margin-bottom: 16px; color: #a7a7a7; }
  .gallery { display: grid; grid-template-columns: repeat(3, 310px); gap: 20px 28px; }
  .gallery figure { margin: 0; }
  .gallery figcaption { margin-bottom: 8px; color: #a7a7a7; font-size: 12px; }
  .gallery .dmq-reminder { margin-bottom: 0; }
  .gallery .dmq-reminder-action, .gallery .dmq-reminder-fold { pointer-events: none; }
  .gallery .nothing { box-sizing: border-box; height: 40px; border: 1px dashed #2a2a2a; border-radius: 4px; color: #5d5d5d; font-size: 12px; display: flex; align-items: center; justify-content: center; }
  .gallery h3 { grid-column: 1 / -1; margin: 6px 0 -8px; color: #d0d0d0; font-size: 13px; }

  .rules { margin: 0; padding-left: 18px; max-width: 760px; color: #d0d0d0; }
  .rules li { margin-bottom: 6px; }
</style>
<link rel="stylesheet" href="@@REMINDER_CSS@@">

<!-- First of all, so it is there before the popup's frame further down starts. -->
<script>
// Stand-ins for what the browser and the outside world give the extension:
// storage, FACEIT's two answers, and the relay. None of this is the extension.
(() => {
  const KEY = 'dmq-next-version-preview';
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { kept = {}; }
  let saved = kept.saved ?? {};
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ saved, inParty: preview.inParty })); } catch {} };
  const listeners = [];
  const presses = new Map(); // the relay's memory: code -> time of the newest press

  window.preview = {
    inParty: kept.inParty ?? true,
    relayAnswering: true,
    lastCode: null,      // the code the extension last used on the relay
    onRelayCall: null,   // (action) => {}
    onAnyChange: null,
    current: () => ({ autoRequeue: true, reminderSize: 'small', skippedMatchId: null, skippedByParty: false, ...saved }),
    clear() { try { localStorage.removeItem(KEY); } catch {} },
    setParty(inParty) { preview.inParty = inParty; keep(); },
    /** A party member's browser tells the relay. */
    friendSkips() {
      if (!preview.lastCode) return false;
      presses.set(preview.lastCode, Math.max(Date.now(), (presses.get(preview.lastCode) ?? 0) + 1));
      return true;
    },
  };

  window.browser = {
    storage: {
      local: {
        get: (defaults) => Promise.resolve({ ...defaults, ...saved }),
        set(changes) {
          const changed = {};
          for (const [name, value] of Object.entries(changes)) {
            if (JSON.stringify(saved[name]) !== JSON.stringify(value)) changed[name] = { oldValue: saved[name], newValue: value };
          }
          saved = { ...saved, ...changes };
          keep();
          if (Object.keys(changed).length) {
            setTimeout(() => {
              listeners.forEach((listener) => listener(changed, 'local'));
              preview.onAnyChange?.();
            }, 0);
          }
          return Promise.resolve();
        },
      },
      onChanged: { addListener: (listener) => listeners.push(listener) },
    },
    runtime: {
      // The background script's part: carry the question to the relay.
      sendMessage(message) {
        if (!message?.partyRelay) return Promise.resolve(undefined);
        preview.lastCode = message.code;
        preview.onRelayCall?.(message.partyRelay);
        // Not answering: the real background script gives up on the relay after 4 seconds.
        if (!preview.relayAnswering) return new Promise((resolve) => setTimeout(() => resolve({ ok: false }), 4000));
        if (message.partyRelay === 'mark') presses.set(message.code, Math.max(Date.now(), (presses.get(message.code) ?? 0) + 1));
        return Promise.resolve({ ok: true, skippedAt: presses.get(message.code) ?? null });
      },
    },
  };

  // FACEIT's answers: who is signed in, and who is in the match with which party.
  const answer = (payload) => Promise.resolve({ ok: true, status: 200, json: async () => ({ payload }) });
  window.fetch = (address) => {
    if (address === '/api/users/v1/sessions/me') return answer({ id: 'you' });
    if (String(address).startsWith('/api/match/v2/match/')) {
      return answer({ teams: {
        faction1: { roster: [{ id: 'you', partyId: preview.inParty ? 'party-a' : 'only-you' }, { id: 'friend', partyId: 'party-a' }, { id: 'p3', partyId: 'p3' }, { id: 'p4', partyId: 'p4' }, { id: 'p5', partyId: 'p5' }] },
        faction2: { roster: ['p6', 'p7', 'p8', 'p9', 'p10'].map((id) => ({ id, partyId: id })) },
      } });
    }
    return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
  };

  // "Tab in the background": what document.hidden says, and the event browsers send with it.
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  preview.setHidden = (value) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
})();
</script>
</head>
<body>
<h1>Next version preview: party skips and the size of the note</h1>
<p class="lede">The note, the popup and every decision on this page are <b>the extension’s own files</b>, read straight from
  the <code>extension</code> folder. Four things are stand-ins: FACEIT’s match room, FACEIT’s answers about who is in the
  match, the browser’s storage, and the relay that passes a skip between party members.</p>

<main>
  <div>
    <h2>Stand-in match room <span>· match @@ROOM_NUMBER@@</span></h2>
    <div class="frame"><div id="room"></div></div>
    <p class="standin-note">FACEIT’s page uses its own font; everything else about the note is as it will be drawn there.</p>
  </div>

  <div class="panel">
    <section class="two-up">
      <div>
        <h2>The popup <span>· the real one, live</span></h2>
        @@REAL_POPUP@@
      </div>
      <div>
        <h2>What happened</h2>
        <ol id="log"></ol>
      </div>
    </section>

    <section>
      <h2>What FACEIT is showing</h2>
      <div class="seg" id="room-state">
        <button class="ctl" type="button" data-state="connecting">Players connecting</button>
        <button class="ctl" type="button" data-state="cancelled">Match dodged</button>
      </div>
    </section>

    <section>
      <h2>Your party <span>· how you queued for this match</span></h2>
      <div class="seg">
        <button class="ctl" type="button" data-party="yes">In a party</button>
        <button class="ctl" type="button" data-party="no">Alone</button>
        <button class="ctl" type="button" id="friend-skips">A party member presses Skip</button>
      </div>
      <p class="hint" id="party-hint"></p>
    </section>

    <section>
      <h2>This tab <span>· and the relay</span></h2>
      <div class="seg">
        <button class="ctl" type="button" data-front="yes">Tab in front</button>
        <button class="ctl" type="button" data-front="no">Tab in the background</button>
        <button class="ctl" type="button" data-relay="yes">Relay answering</button>
        <button class="ctl" type="button" data-relay="no">Relay not answering</button>
      </div>
      <p class="hint">In the background the extension stops asking the relay, and asks once more at the moment of a dodge.</p>
    </section>

    <section>
      <div class="seg">
        <button class="ctl" type="button" id="next">Next match</button>
        <button class="ctl" type="button" id="reset">Start over</button>
      </div>
    </section>
  </div>
</main>

<div class="block">
  <h2>The note in every state <span>· copies of the real one, held still</span></h2>
  <div class="gallery" id="gallery"></div>
</div>

<div class="block">
  <h2>The rules it follows</h2>
  <ul class="rules">
    <li>In a party of two or more, pressing Skip this match also skips it for every party member who has the extension. Their note changes within about two seconds while they are looking at the match room.</li>
    <li>Only a skip is passed on. Undo is your own: it re-arms your browser and nobody else’s, so nothing that arrives from outside can put you in a queue.</li>
    <li>A skip you undid does not come back. A new press by a party member does.</li>
    <li>A tab in the background does not ask the relay. At the moment of a dodge it asks once, so a skip pressed in the meantime still counts. If the relay doesn’t answer within a second, Play is pressed anyway.</li>
    <li>Alone, the extension never contacts the relay at all.</li>
    <li>Small shows the button without the sentence, with a fold arrow in its corner. The arrow opens the note to its sentence, which names the extension, and folds it again. It changes nothing that is saved: the next match starts folded.</li>
    <li>Small is what a new install starts with.</li>
    <li>Hidden shows nothing, unless the match has been skipped: then the small note is there so the skip can be seen and undone. While Hidden is picked, the popup grows by one line that says what it costs you.</li>
  </ul>
</div>


<!-- The extension's own files, in the order the manifest loads them. The one
     exception is the relay's address, which is filled in here so that party
     skips are switched on for this page. -->
<script src="@@SETTINGS_JS@@"></script>
<script>const PARTY_RELAY_URL = 'the-stand-in-relay-on-this-page';</script>
<script src="@@FACEIT_PAGE_JS@@"></script>
<script src="@@REMINDER_JS@@"></script>
<script src="@@PARTY_SKIP_JS@@"></script>
<script src="@@AUTO_REQUEUE_JS@@"></script>

<script>
// Copies of the real note in each of its states, made with the extension's own
// createReminder before anything else is on the page.
(() => {
  const gallery = document.getElementById('gallery');
  const realPlacement = placeUnderCountdown;
  let made = null;
  placeUnderCountdown = (element) => { made = element; };
  const copyOf = (look, opened = false) => {
    createReminder(() => {}).show(look);
    if (opened) made.querySelector('.dmq-reminder-fold').click(); // the real arrow, pressed once
    const copy = made.cloneNode(true);
    copy.querySelectorAll('button').forEach((button) => { button.tabIndex = -1; });
    return copy;
  };
  const states = (small) => [['Armed', { skipped: false, byParty: false, small }], ['Skipped by you', { skipped: true, byParty: false, small }], ['Skipped by your party', { skipped: true, byParty: true, small }]];
  const rows = [
    ['Full', states(false)],
    ['Small', states(true)],
    ['Small, opened with its arrow', states(true).map(([caption, look]) => [caption, look, true])],
    ['Hidden', [['Armed', null], ...states(true).slice(1)]],
  ];
  for (const [size, states] of rows) { // (each row's own list of states)
    const title = document.createElement('h3');
    title.textContent = size;
    gallery.append(title);
    for (const [caption, look, opened] of states) {
      const figure = document.createElement('figure');
      const label = document.createElement('figcaption');
      label.textContent = caption;
      figure.append(label);
      if (look) figure.append(copyOf(look, opened));
      else { const none = document.createElement('div'); none.className = 'nothing'; none.textContent = 'no note'; figure.append(none); }
      gallery.append(figure);
    }
  }

  placeUnderCountdown = realPlacement;
})();

// The stand-in room and this page's controls.
(() => {
  const MATCH_ID = '@@MATCH_ID@@';
  const room = document.getElementById('room');
  const log = document.getElementById('log');

  let roomState = null;
  let secondsLeft = 180;
  let noteLook = 'none';
  let friendPressedAt = null;
  let dodgedAt = null;
  let askedSinceDodge = 0;

  function say(text, byExtension = false) {
    const line = document.createElement('li');
    if (byExtension) line.className = 'ext';
    line.innerHTML = text;
    log.append(line);
    while (log.children.length > 7) log.firstElementChild.remove();
  }
  const clock = () => `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const seconds = (ms) => (ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

  const views = {
    connecting() {
      room.innerHTML = `
        <div class="connect Ready__Container-sc-3a6b7489-0 standin">
          <h6>Time to connect</h6>
          <h5 id="timer">${clock()}</h5>
          <div class="row-title">Server</div>
          <div class="row">Chicago</div>
        </div>`;
    },
    cancelled() {
      room.innerHTML = `
        <div class="cancelled MatchRoomCancelled__StyledCard-sc-5d1f2a7c-0 standin">
          <div class="cancelled-title">Priority Requeue Activated!</div>
          <p>The match was called off because a player didn’t connect.</p>
          <button type="button" class="play MatchRoomCancelled__StyledButton-sc-5d1f2a7c-1 standin" disabled>Play</button>
        </div>`;
      const play = room.querySelector('.play');
      let pressed = false;
      let usableAt = null;
      dodgedAt = performance.now();
      askedSinceDodge = 0;
      play.addEventListener('click', (event) => {
        pressed = true;
        if (event.isTrusted) say('You pressed Play yourself.');
        else say(`<b>Don’t Miss Queue pressed Play</b> ${seconds(performance.now() - usableAt)} after FACEIT made it usable.`, true);
        show('queue');
      });
      // FACEIT keeps Play disabled for a moment after the card appears.
      setTimeout(() => {
        if (!play.isConnected) return;
        play.disabled = false;
        usableAt = performance.now();
        setTimeout(() => { if (play.isConnected && !pressed) say(`Play was left alone: ${whyLeftAlone()}.`); }, 1400);
      }, 700);
    },
    queue() {
      room.innerHTML = '<div class="elsewhere"><b>Searching for a match…</b>On FACEIT you are now on the matchmaking page, back in the queue.</div>';
    },
  };

  function whyLeftAlone() {
    const settings = preview.current();
    if (!settings.autoRequeue) return 'auto requeue is off';
    if (settings.skippedMatchId === MATCH_ID) return settings.skippedByParty ? 'your party skipped this match' : 'you pressed Skip this match';
    return 'the extension never saw this match counting down';
  }

  function show(state) {
    roomState = state;
    views[state]();
    for (const button of document.querySelectorAll('#room-state .ctl')) button.setAttribute('aria-pressed', String(button.dataset.state === state));
    drawControls();
  }

  function drawControls() {
    for (const button of document.querySelectorAll('[data-party]')) button.setAttribute('aria-pressed', String((button.dataset.party === 'yes') === preview.inParty));
    for (const button of document.querySelectorAll('[data-front]')) button.setAttribute('aria-pressed', String((button.dataset.front === 'yes') === !document.hidden));
    for (const button of document.querySelectorAll('[data-relay]')) button.setAttribute('aria-pressed', String((button.dataset.relay === 'yes') === preview.relayAnswering));
    document.getElementById('friend-skips').disabled = !preview.inParty || roomState !== 'connecting';
    document.getElementById('party-hint').textContent = preview.inParty
      ? 'You and one friend queued together. The button plays the friend, who also has the extension.'
      : 'You queued alone: the extension does not contact the relay at all. Changing this starts the match again.';
  }

  // Watch what the extension does to the room, and say so.
  function readNote() {
    const note = room.querySelector('.dmq-reminder');
    const look = !note ? 'none' : note.classList.contains('dmq-by-party') ? 'party' : note.classList.contains('dmq-skipped') ? 'skipped' : 'armed';
    if (look === noteLook) return;
    const before = noteLook;
    noteLook = look;
    if (look === 'party') {
      say(`<b>Don’t Miss Queue heard it</b>${friendPressedAt ? ` ${seconds(performance.now() - friendPressedAt)} later` : ''}: this match won’t be requeued.`, true);
    } else if (look === 'skipped') {
      say(preview.inParty ? 'You pressed Skip this match. It was passed to your party.' : 'You pressed Skip this match.');
    } else if (look === 'armed' && before !== 'none') {
      say('Undo: requeue is back on for this match, for you.');
    } else if (look === 'armed') {
      say('The note appeared under the timer.', true);
    } else if (roomState === 'connecting') {
      say(preview.current().autoRequeue ? 'No note: its size is set to Hidden.' : 'The note left: auto requeue is off.', true);
    }
  }
  new MutationObserver(() => setTimeout(readNote, 0)).observe(room, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

  preview.onRelayCall = (action) => {
    if (roomState === 'cancelled' && action === 'read') {
      askedSinceDodge += 1;
      if (askedSinceDodge === 1) say(preview.relayAnswering ? 'Dodge: the extension asked the relay one last time.' : 'Dodge: the extension asked the relay, which is not answering. It waits one second at most.', true);
    }
  };

  setInterval(() => {
    if (roomState !== 'connecting' || secondsLeft === 0) return;
    secondsLeft -= 1;
    const timer = document.getElementById('timer');
    if (timer) timer.textContent = clock();
  }, 1000);

  document.getElementById('room-state').addEventListener('click', (event) => {
    const state = event.target.closest('.ctl')?.dataset.state;
    if (state && state !== roomState) { if (state === 'cancelled') say('The match was dodged.'); show(state); }
  });
  document.getElementById('friend-skips').addEventListener('click', () => {
    if (preview.friendSkips()) { friendPressedAt = performance.now(); say('A party member pressed Skip this match.'); }
    else say('The extension has not found your party yet. Try again in a moment.');
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('.ctl');
    if (!button) return;
    if (button.dataset.party) {
      const inParty = button.dataset.party === 'yes';
      if (inParty !== preview.inParty) { preview.setParty(inParty); location.reload(); }
    }
    if (button.dataset.front) {
      const front = button.dataset.front === 'yes';
      if (front === document.hidden) { preview.setHidden(!front); say(front ? 'The tab is in front again.' : 'The tab is now in the background.'); drawControls(); }
    }
    if (button.dataset.relay) {
      preview.relayAnswering = button.dataset.relay === 'yes';
      drawControls();
    }
  });
  document.getElementById('next').addEventListener('click', () => { location.href = '@@NEXT_ROOM@@'; });
  document.getElementById('reset').addEventListener('click', () => { preview.clear(); location.href = '@@FIRST_ROOM@@'; });

  // The popup's frame is as tall as the popup turns out to be.
  for (const popup of document.querySelectorAll('iframe.popup')) {
    const fit = () => { const height = popup.contentDocument?.body?.getBoundingClientRect().height; if (height) popup.style.height = `${Math.ceil(height)}px`; };
    const follow = () => { fit(); if (popup.contentDocument?.body) new ResizeObserver(fit).observe(popup.contentDocument.body); };
    popup.addEventListener('load', follow);
    if (popup.contentDocument?.readyState === 'complete') follow();
  }

  preview.onAnyChange = () => { drawControls(); setTimeout(readNote, 0); };
  show('connecting');
})();
</script>

<script src="@@MAIN_JS@@"></script>
</body>
</html>
"""

room_ids = [f"1-preview-{n:04d}" for n in range(1, ROOMS + 1)]
real = frame(real_popup(), "The extension's popup", 'id="real-popup"')
for index, match_id in enumerate(room_ids):
    folder = OUT / "en" / "cs2" / "room" / match_id
    folder.mkdir(parents=True, exist_ok=True)
    following = room_ids[(index + 1) % ROOMS]
    values = {
        "ROOM_NUMBER": str(index + 1),
        "MATCH_ID": match_id,
        "NEXT_ROOM": f"../{following}/index.html",
        "FIRST_ROOM": f"../{room_ids[0]}/index.html",
        "REMINDER_CSS": ext_url("content/reminder.css"),
        "SETTINGS_JS": ext_url("shared/settings.js"),
        "FACEIT_PAGE_JS": ext_url("content/faceit-page.js"),
        "REMINDER_JS": ext_url("content/reminder.js"),
        "PARTY_SKIP_JS": ext_url("content/party-skip.js"),
        "AUTO_REQUEUE_JS": ext_url("content/auto-requeue.js"),
        "MAIN_JS": ext_url("content/main.js"),
        "REAL_POPUP": real,
    }
    page = PAGE
    for name, value in values.items():
        assert f"@@{name}@@" in page, name
        page = page.replace(f"@@{name}@@", value)
    assert "@@" not in page, re.findall(r"@@\w+@@", page)
    (folder / "index.html").write_text(page)

print(f"wrote {ROOMS} rooms under {OUT}")
print((OUT / "en" / "cs2" / "room" / room_ids[0] / "index.html").as_uri())
