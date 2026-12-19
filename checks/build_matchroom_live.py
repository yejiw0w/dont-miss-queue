"""Builds a live preview of the match-room part of Don't Miss Queue.

The preview pages load the extension's own files straight from the extension
folder (settings.js, faceit-page.js, reminder.js, auto-requeue.js, main.js and
reminder.css), so the note, its button and every decision are the real code.
Only two things are stand-ins: FACEIT's match room (a block with the same
component names FACEIT uses) and the browser's extension storage.

Each page sits at .../room/<match id>/index.html, because the extension reads
the match id from the address the same way it does on faceit.com.

Usage: python3 build_matchroom_live.py <extension folder> <output folder>
"""
import json
import pathlib
import re
import shutil
import sys

EXT = pathlib.Path(sys.argv[1]).resolve()
OUT = pathlib.Path(sys.argv[2]).resolve()
ROOMS = 12

manifest = json.loads((EXT / "manifest.json").read_text())
version = manifest["version"]


def ext_url(relative):
    path = EXT / relative
    assert path.is_file(), f"missing {path}"
    return path.as_uri()


# The four looks of the button, shown side by side. The rules are the
# extension's own, with each state swapped for a class so that all four can be
# on screen at once.
reminder_css = (EXT / "content" / "reminder.css").read_text()
forced_rules = []
for state, forced in ((":hover", ".look-pointed"), (":focus-visible", ".look-keyboard"), (":active", ".look-pressed")):
    found = re.search(r"\.dmq-reminder-action" + re.escape(state) + r"\s*\{[^}]*\}", reminder_css)
    assert found, f"reminder.css has no rule for {state}"
    forced_rules.append(found.group(0).replace(".dmq-reminder-action" + state, ".dmq-reminder-action" + forced))
FORCED_CSS = "\n".join(forced_rules)

PAGE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Match room preview: Don't Miss Queue v@@VERSION@@</title>
<style>
  html { background: #0b0b0b; color: #f1f1f1; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  body { margin: 0 auto; padding: 36px 32px 64px; max-width: 1010px; }
  h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.25; }
  h2 { margin: 0 0 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: #a7a7a7; }
  h2 span { letter-spacing: 0; text-transform: none; font-weight: 400; color: #6f6f6f; }
  p { margin: 0; }
  .lede { max-width: 720px; color: #a7a7a7; }
  .lede b { color: #f1f1f1; font-weight: 600; }
  main { display: grid; grid-template-columns: 401px 1fr; gap: 36px; margin-top: 30px; align-items: start; }

  /* The stand-in for FACEIT's match room. */
  .frame { box-sizing: border-box; width: 401px; min-height: 330px; padding: 28px; border: 1px solid #2a2a2a; border-radius: 10px; background: #121212; }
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

  /* This page's own controls. Nothing here is part of the extension. */
  .panel > section { margin-bottom: 26px; }
  .seg { display: flex; flex-wrap: wrap; gap: 8px; }
  .ctl { height: 32px; padding: 0 12px; border: 1px solid #383838; border-radius: 4px; background: transparent; color: #d0d0d0; font: 600 13px/1 system-ui, sans-serif; cursor: pointer; }
  .ctl:hover { background: #1d1d1d; }
  .ctl[aria-pressed="true"] { border-color: #f1f1f1; background: #f1f1f1; color: #121212; }
  .saved { margin-top: 8px; color: #6f6f6f; font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; }
  #log { margin: 0; padding: 0; list-style: none; min-height: 132px; }
  #log li { padding: 5px 0 5px 14px; border-left: 2px solid #2a2a2a; color: #a7a7a7; }
  #log li:last-child { border-left-color: #ff4b00; color: #f1f1f1; }
  #log li.ext b { color: #ff4b00; font-weight: 600; }

  .block { margin-top: 44px; }
  .looks { display: grid; grid-template-columns: 345px 345px; gap: 22px 36px; }
  .looks figure { margin: 0; }
  .looks figcaption { margin-bottom: 8px; color: #a7a7a7; font-size: 12px; }
  .looks .dmq-reminder { margin-bottom: 0; }
  .looks .dmq-reminder-action { pointer-events: none; }
  .looks-empty { color: #6f6f6f; }
  .pictures { display: grid; gap: 14px; }
  .pictures img { display: block; width: 715px; max-width: 100%; border: 1px solid #2a2a2a; border-radius: 6px; }
  .pictures figure { margin: 0; }
  .pictures figcaption { margin-bottom: 6px; color: #a7a7a7; font-size: 12px; }
  .rules { margin: 0; padding-left: 18px; max-width: 720px; color: #d0d0d0; }
  .rules li { margin-bottom: 6px; }
</style>
<link rel="stylesheet" href="@@REMINDER_CSS@@">
<style>
/* The extension's own rules for pointing, Tab and pressing, held in place for
   the four still pictures further down. */
@@FORCED_CSS@@
</style>
</head>
<body>
<h1>Match room preview</h1>
<p class="lede">This page runs the extension’s own match-room files, <b>version @@VERSION@@</b>, straight from the
  <code>extension</code> folder. The room below is a stand-in for FACEIT’s; the note, its button and every decision
  are the real code. Point at the button, press it, and use the controls on the right to move the room along.</p>

<main>
  <div>
    <h2>Stand-in match room <span>· match @@ROOM_NUMBER@@ · id @@MATCH_ID@@</span></h2>
    <div class="frame"><div id="room"></div></div>
    <p class="standin-note">FACEIT’s page uses its own font; the pictures further down show the note in it.</p>
  </div>

  <div class="panel">
    <section>
      <h2>What FACEIT is showing</h2>
      <div class="seg" id="room-state">
        <button class="ctl" type="button" data-state="connecting">Players connecting</button>
        <button class="ctl" type="button" data-state="cancelled">Match dodged</button>
        <button class="ctl" type="button" data-state="elsewhere">Anything else</button>
      </div>
    </section>

    <section>
      <h2>Auto requeue <span>· the setting in the toolbar popup</span></h2>
      <div class="seg" id="setting">
        <button class="ctl" type="button" data-on="true">On</button>
        <button class="ctl" type="button" data-on="false">Off</button>
      </div>
      <p class="saved" id="saved"></p>
    </section>

    <section>
      <h2>What happened</h2>
      <ol id="log"></ol>
    </section>

    <section>
      <h2>Other rooms</h2>
      <div class="seg">
        <button class="ctl" type="button" id="next">Next match</button>
        <button class="ctl" type="button" id="reopen">Reopen this room already dodged</button>
        <button class="ctl" type="button" id="reset">Start over</button>
      </div>
    </section>
  </div>
</main>

<div class="block">
  <h2>The button’s four looks <span>· held still, side by side</span></h2>
  <div class="looks" id="looks"><p class="looks-empty">Shown once the note is on screen.</p></div>
</div>

<div class="block">
  <h2>The same note on FACEIT’s own page <span>· pictures taken 17 Dec 2026</span></h2>
  <div class="pictures">
    <figure><figcaption>At rest: before and after Skip this match</figcaption><img src="@@PICTURE_REST@@" alt="The note on FACEIT's page, at rest"></figure>
    <figure><figcaption>Pointed at: the orange wash appears, and nothing moves</figcaption><img src="@@PICTURE_POINTED@@" alt="The note on FACEIT's page with the button pointed at"></figure>
  </div>
</div>

<div class="block">
  <h2>The rules it follows</h2>
  <ul class="rules">
    <li>The note is on the page only while FACEIT shows the “Time to connect” countdown and auto requeue is on.</li>
    <li>If that match is then dodged, the extension presses FACEIT’s Play button as soon as FACEIT enables it. It presses it once per match.</li>
    <li>Skip this match leaves that one match alone. Undo takes it back. The next match is not affected.</li>
    <li>It acts only on a match it saw counting down in this tab. Opening a room that was already dodged does nothing.</li>
    <li>Pointing at the button gives it a faint orange wash, Tab gives it a stronger wash and a thin outline, and pressing gives the strongest wash. The button and its lettering never move, and nothing fades.</li>
  </ul>
</div>

<script>
// A stand-in for the browser's extension storage, which a plain web page does
// not have. It behaves like the real one where the extension can tell: values
// are saved, and listeners hear about a change only when a value really changed.
(() => {
  const KEY = 'dmq-matchroom-preview';
  // This page is about the full note, so it starts as if Full had been picked in the popup.
  let saved = { reminderSize: 'full' };
  try { saved = { ...saved, ...(JSON.parse(localStorage.getItem(KEY)) ?? {}) }; } catch { saved = { reminderSize: 'full' }; }
  const listeners = [];
  window.previewStorage = {
    current: () => ({ autoRequeue: true, skippedMatchId: null, ...saved }),
    clear() { saved = { reminderSize: 'full' }; try { localStorage.removeItem(KEY); } catch {} },
    onAnyChange: null,
  };
  window.browser = {
    storage: {
      local: {
        get: (defaults) => Promise.resolve({ ...defaults, ...saved }),
        set(changes) {
          const changed = {};
          for (const [name, value] of Object.entries(changes)) {
            if (saved[name] !== value) changed[name] = { oldValue: saved[name], newValue: value };
          }
          saved = { ...saved, ...changes };
          try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
          if (Object.keys(changed).length) {
            setTimeout(() => {
              listeners.forEach((listener) => listener(changed, 'local'));
              window.previewStorage.onAnyChange?.();
            }, 0);
          }
          return Promise.resolve();
        },
      },
      onChanged: { addListener: (listener) => listeners.push(listener) },
    },
  };
})();
</script>

<!-- The extension's own files, in the order the manifest loads them. -->
<script src="@@SETTINGS_JS@@"></script>
<script src="@@RELAY_ADDRESS_JS@@"></script>
<script src="@@FACEIT_PAGE_JS@@"></script>
<script src="@@REMINDER_JS@@"></script>
<script src="@@PARTY_SKIP_JS@@"></script>
<script src="@@AUTO_REQUEUE_JS@@"></script>

<script>
// The stand-in room and this page's controls. None of this is the extension.
(() => {
  const MATCH_ID = '@@MATCH_ID@@';
  const NEXT_ROOM = '@@NEXT_ROOM@@';
  const FIRST_ROOM = '@@FIRST_ROOM@@';
  const room = document.getElementById('room');
  const log = document.getElementById('log');
  const startCancelled = new URLSearchParams(location.search).get('start') === 'cancelled';

  let roomState = null;
  let secondsLeft = 180;
  let noteStatus = 'hidden';      // what the extension's note is showing
  let sawCountdown = false;       // has the extension seen this match counting down
  let pressedOnce = false;        // has the extension already pressed Play here
  let looksDrawn = false;

  function say(text, byExtension = false) {
    const line = document.createElement('li');
    if (byExtension) line.className = 'ext';
    line.innerHTML = text;
    log.append(line);
    while (log.children.length > 7) log.firstElementChild.remove();
  }

  const clock = () => `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`;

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
      play.addEventListener('click', (event) => {
        pressed = true;
        if (event.isTrusted) {
          say('You pressed Play yourself.');
        } else {
          pressedOnce = true;
          say('<b>Don’t Miss Queue pressed Play.</b> FACEIT puts you back in the queue.', true);
        }
        show('queue');
      });
      // FACEIT keeps Play disabled for a moment after the card appears.
      setTimeout(() => {
        if (!play.isConnected) return;
        play.disabled = false;
        setTimeout(() => {
          if (play.isConnected && !pressed) say(`Play was left alone: ${whyLeftAlone()}.`);
        }, 350);
      }, 700);
    },
    elsewhere() {
      room.innerHTML = '<div class="elsewhere"><b>Match room</b>Voting, in game or finished: no countdown on the page.</div>';
    },
    queue() {
      room.innerHTML = '<div class="elsewhere"><b>Searching for a match…</b>On FACEIT you are now on the matchmaking page, back in the queue.</div>';
    },
  };

  function whyLeftAlone() {
    const settings = previewStorage.current();
    if (!settings.autoRequeue) return 'auto requeue is off';
    if (settings.skippedMatchId === MATCH_ID) return 'you pressed Skip this match';
    if (!sawCountdown) return 'the extension never saw this match counting down';
    if (pressedOnce) return 'it presses Play once per match, and already has';
    return 'no reason this page knows of, which would be a bug';
  }

  function show(state) {
    roomState = state;
    views[state]();
    for (const button of document.querySelectorAll('#room-state .ctl')) {
      button.setAttribute('aria-pressed', String(button.dataset.state === state));
    }
  }

  function drawSetting() {
    const settings = previewStorage.current();
    for (const button of document.querySelectorAll('#setting .ctl')) {
      button.setAttribute('aria-pressed', String(button.dataset.on === String(settings.autoRequeue)));
    }
    document.getElementById('saved').textContent =
      `saved: auto requeue ${settings.autoRequeue ? 'on' : 'off'} · skipped match: ${settings.skippedMatchId ?? 'none'}`;
    if (!settings.autoRequeue) sawCountdown = false; // switching it off makes it forget, as in the extension
  }

  // Watch what the extension does to the room, and say so.
  function readNote() {
    const note = room.querySelector('.dmq-reminder');
    const status = !note ? 'hidden' : note.classList.contains('dmq-skipped') ? 'skipped' : 'armed';
    if (note) sawCountdown = true;
    if (note && !looksDrawn && status === 'armed') drawLooks(note);
    if (status === noteStatus) return;
    const before = noteStatus;
    noteStatus = status;
    if (before === 'hidden') {
      say(status === 'armed' ? 'The note appeared under the timer.' : 'The note appeared, already set to skip this match.', true);
    } else if (status === 'hidden') {
      say(previewStorage.current().autoRequeue ? 'The note left with the countdown.' : 'The note left: auto requeue is off.', true);
    } else if (status === 'skipped') {
      say('Skip this match: this one match will be left alone.');
    } else {
      say('Undo: requeue is back on for this match.');
    }
  }
  new MutationObserver(() => setTimeout(readNote, 0))
    .observe(room, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

  // Four copies of the real note, each with one of its looks held in place.
  function drawLooks(note) {
    looksDrawn = true;
    const looks = document.getElementById('looks');
    looks.textContent = '';
    for (const [caption, forced] of [['At rest', ''], ['Pointed at', 'look-pointed'], ['Reached with Tab', 'look-keyboard'], ['While pressed', 'look-pressed']]) {
      const figure = document.createElement('figure');
      const label = document.createElement('figcaption');
      label.textContent = caption;
      const copy = note.cloneNode(true);
      const button = copy.querySelector('.dmq-reminder-action');
      button.tabIndex = -1;
      if (forced) button.classList.add(forced);
      figure.append(label, copy);
      looks.append(figure);
    }
  }

  setInterval(() => {
    if (roomState !== 'connecting' || secondsLeft === 0) return;
    secondsLeft -= 1;
    const timer = document.getElementById('timer');
    if (timer) timer.textContent = clock();
  }, 1000);

  document.getElementById('room-state').addEventListener('click', (event) => {
    const state = event.target.closest('.ctl')?.dataset.state;
    if (state && state !== roomState) show(state);
  });
  document.getElementById('setting').addEventListener('click', (event) => {
    const on = event.target.closest('.ctl')?.dataset.on;
    if (on) browser.storage.local.set({ autoRequeue: on === 'true' });
  });
  document.getElementById('next').addEventListener('click', () => { location.href = NEXT_ROOM; });
  document.getElementById('reopen').addEventListener('click', () => { location.href = 'index.html?start=cancelled'; });
  document.getElementById('reset').addEventListener('click', () => { previewStorage.clear(); location.href = FIRST_ROOM; });

  previewStorage.onAnyChange = drawSetting;
  drawSetting();
  if (startCancelled) say('You opened a room that was already dodged.');
  show(startCancelled ? 'cancelled' : 'connecting');
})();
</script>

<script src="@@MAIN_JS@@"></script>
</body>
</html>
"""

# The two pictures of the note on FACEIT's own page live in pictures/ next to this script.
OUT.parent.mkdir(parents=True, exist_ok=True)
for picture in ("matchroom-button-on-faceit-at-rest.png", "matchroom-button-on-faceit-pointed-at.png"):
    shutil.copy(pathlib.Path(__file__).resolve().parent / "pictures" / picture, OUT.parent / picture)

room_ids = [f"1-preview-{n:04d}" for n in range(1, ROOMS + 1)]
for index, match_id in enumerate(room_ids):
    folder = OUT / "en" / "cs2" / "room" / match_id
    folder.mkdir(parents=True, exist_ok=True)
    following = room_ids[(index + 1) % ROOMS]
    values = {
        "VERSION": version,
        "ROOM_NUMBER": str(index + 1),
        "MATCH_ID": match_id,
        "NEXT_ROOM": f"../{following}/index.html",
        "FIRST_ROOM": f"../{room_ids[0]}/index.html",
        "REMINDER_CSS": ext_url("content/reminder.css"),
        "FORCED_CSS": FORCED_CSS,
        "SETTINGS_JS": ext_url("shared/settings.js"),
        "FACEIT_PAGE_JS": ext_url("content/faceit-page.js"),
        "REMINDER_JS": ext_url("content/reminder.js"),
        "RELAY_ADDRESS_JS": ext_url("shared/relay-address.js"),
        "PARTY_SKIP_JS": ext_url("content/party-skip.js"),
        "AUTO_REQUEUE_JS": ext_url("content/auto-requeue.js"),
        "MAIN_JS": ext_url("content/main.js"),
        "PICTURE_REST": "../../../../../matchroom-button-on-faceit-at-rest.png",
        "PICTURE_POINTED": "../../../../../matchroom-button-on-faceit-pointed-at.png",
    }
    page = PAGE
    for name, value in values.items():
        page = page.replace(f"@@{name}@@", value)
    assert "@@" not in page, "a placeholder was left unfilled"
    (folder / "index.html").write_text(page)

first = OUT / "en" / "cs2" / "room" / room_ids[0] / "index.html"
print(f"wrote {ROOMS} rooms for version {version}")
print(first.as_uri())
