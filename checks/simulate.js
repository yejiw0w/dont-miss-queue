// Runs the extension's real scripts against a fake browser and a fake FACEIT
// page, to check the wiring and the requeue rules without a live match.
// Usage: node simulate.js <path to the extension folder>
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const contentFiles = manifest.content_scripts[0].js;

/** A fake chrome.storage shared by the "tab" and the "popup". */
function fakeStorage(alreadySaved = {}) {
  const data = { ...alreadySaved };
  const listeners = [];
  return {
    api: {
      storage: {
        local: {
          get: async (defaults) => ({ ...defaults, ...data }),
          set: async (changes) => {
            Object.assign(data, changes);
            listeners.forEach((l) => l(changes, 'local'));
          },
        },
        onChanged: { addListener: (l) => listeners.push(l) },
      },
    },
  };
}

/** Just enough of a document for content/reminder.js to build its element. */
function fakeDocument(page, extra = {}) {
  const node = () => ({
    className: '', textContent: '', type: '', children: [], handlers: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    remove() { if (page.reminderBox === this) page.reminderShown = false; },
  });
  const textNode = (text) => ({ ...node(), textContent: text });
  return { documentElement: {}, createElement: node, createElementNS: () => node(), createTextNode: textNode, hidden: false, addEventListener() {}, ...extra };
}

/** The scripts as shipped, except where a test needs a relay address or shorter waits. */
function sourceOf(file, { relay = null } = {}) {
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  const change = (from, to) => {
    if (!source.includes(from)) throw new Error(`${file}: expected to find ${from}`);
    source = source.replace(from, to);
  };
  if (file === 'shared/relay-address.js') {
    const line = /const PARTY_RELAY_URL = '([^']*)';/;
    if (!line.test(source)) throw new Error(`${file}: expected the address line`);
    source = source.replace(line, `const PARTY_RELAY_URL = '${relay ?? ''}';`);
  }
  if (file === 'content/party-skip.js') {
    change('const ASK_EVERY_MS = 2000;', 'const ASK_EVERY_MS = 20;');
    change('const LAST_LOOK_MS = 1000;', 'const LAST_LOOK_MS = 120;');
    change('const PARTY_LOOKUP_GAP_MS = 1500;', 'const PARTY_LOOKUP_GAP_MS = 5;');
  }
  return source;
}

/** A stand-in for the relay service itself: the newest press per code, and a log of every call. */
function fakeRelayService() {
  const presses = new Map();
  const service = {
    calls: [], mode: 'up', // 'up', 'down' (errors at once), 'hung' (never answers) or 'held' (answers when released)
    held: [],
    fetch(address, options = {}) {
      service.calls.push(`${options.method} ${address}`);
      service.lastOptions = options;
      if (service.mode === 'hung') return new Promise(() => {});
      if (service.mode === 'down') return Promise.reject(new TypeError('Failed to fetch'));
      const respond = () => {
        const code = address.split('/').pop();
        if (options.method === 'POST') presses.set(code, Math.max(Date.now(), (presses.get(code) ?? 0) + 1));
        return { ok: true, json: async () => ({ skippedAt: presses.get(code) ?? null }) };
      };
      if (service.mode === 'held') return new Promise((resolve) => { service.held.push(() => resolve(respond())); });
      return Promise.resolve(respond());
    },
    /** Lets every held call through. */
    release() { service.held.splice(0).forEach((answerNow) => answerNow()); },
    get codes() { return [...presses.keys()]; },
    count(method) { return service.calls.filter((c) => c.startsWith(method)).length; },
  };
  return service;
}

/** What FACEIT's data service says about one match: who is in it and in which party. */
function fakeFaceit(matchId, teams) {
  const faceit = {
    calls: [], failing: 0, // answer this many requests with an error first
    fetch(me) {
      return async (address) => {
        faceit.calls.push(address);
        if (faceit.failing > 0) { faceit.failing -= 1; return { ok: false, status: 429, json: async () => ({}) }; }
        if (address === '/api/users/v1/sessions/me') return { ok: true, json: async () => ({ payload: { id: me, email: 'never-read@example.com' } }) };
        if (address === `/api/match/v2/match/${matchId}`) {
          const roster = (players) => players.map(([id, partyId]) => (partyId === undefined ? { id } : { id, partyId }));
          return { ok: true, json: async () => ({ payload: { teams: { faction1: { roster: roster(teams[0]) }, faction2: { roster: roster(teams[1]) } } } }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      };
    },
  };
  return faceit;
}

/** A fake faceit.com tab running the content scripts listed in the manifest. */
function openTab(storage, pathname, { relay = null, background = null, faceit = null, me = null } = {}) {
  const page = { state: null, button: null, clicks: 0, observers: [], reminderBox: null, reminderShown: false, messages: [] };
  const visibilityListeners = [];
  const doc = fakeDocument(page, { addEventListener(type, handler) { if (type === 'visibilitychange') visibilityListeners.push(handler); } });
  const context = vm.createContext({
    chrome: {
      ...storage.api,
      runtime: {
        sendMessage(message) {
          page.messages.push(message);
          if (page.orphaned) throw new Error('Extension context invalidated.');
          return background ? background.deliver(message) : Promise.resolve(undefined);
        },
      },
    },
    location: { pathname },
    document: doc,
    fetch: faceit ? faceit.fetch(me) : () => { page.strayFetches = (page.strayFetches ?? 0) + 1; return Promise.reject(new Error('no network in this test')); },
    crypto: require('crypto').webcrypto, TextEncoder, setTimeout, clearTimeout,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { page.observers.push(this); }
      disconnect() { page.observers = page.observers.filter((o) => o !== this); }
    },
  });
  for (const file of contentFiles) {
    vm.runInContext(sourceOf(file, { relay }), context, { filename: file });
  }
  page.setHidden = (hidden) => { doc.hidden = hidden; visibilityListeners.forEach((l) => l()); };
  // Stand in for the functions that read and change the real page.
  context.page = page;
  vm.runInContext(
    `readMatchState = () => page.state;
     findQueueButton = () => page.button;
     placeUnderCountdown = (element) => { page.reminderBox = element; page.reminderShown = true; };`,
    context,
  );
  // The box holds [the wordings, the button]; its class says which wording shows.
  // The button holds [a status only seen at the small size, the label].
  const reminderButton = () => page.reminderBox.children[1];
  page.reminderWords = () => {
    const [armed, skipped, partySkipped] = page.reminderBox.children[0].children;
    const look = page.reminderBox.className;
    const showing = look.includes('dmq-by-party') ? partySkipped : look.includes('dmq-skipped') ? skipped : armed;
    return showing.children.map((n) => n.textContent).join('');
  };
  page.reminderAction = () => reminderButton().children[1].textContent;
  page.reminderStatus = () => reminderButton().children[0].textContent;
  /** What is on screen: 'none', or the size and what the button reads at that size. */
  page.note = () => {
    if (!page.reminderShown) return 'none';
    const look = page.reminderBox.className;
    // 'opened' is the small note after its fold arrow has been pressed.
    if (!look.includes('dmq-small')) return `${look.includes('dmq-foldable') ? 'opened' : 'full'}: ${page.reminderWords()} [${page.reminderAction()}]`;
    return `small: [${[look.includes('dmq-skipped') ? page.reminderStatus() : '', page.reminderAction()].filter(Boolean).join(' · ')}]`;
  };
  // The fold arrow is the box's third child; it holds the drawing, which holds the line.
  const foldButton = () => page.reminderBox.children[2];
  page.pressFold = () => foldButton().handlers.click();
  /** Whether the note has an arrow, and what the arrow says about itself. */
  page.arrow = () => {
    if (!page.reminderBox.className.includes('dmq-foldable')) return 'no arrow';
    const line = foldButton().children[0].children[0].attributes.d;
    return `${foldButton().attributes['aria-expanded'] === 'true' ? 'open' : 'folded'} / ${foldButton().attributes['aria-label']} / points ${line.includes('8l') ? 'down' : 'up'}`;
  };
  page.pressReminder = () => reminderButton().handlers.click();
  page.mutate = () => page.observers.forEach((o) => o.callback());
  page.makeButton = (disabled = false) => ({ disabled, click: () => { page.clicks += 1; } });
  page.goTo = (p) => { context.location.pathname = p; };
  return page;
}

/** A fake popup running shared/settings.js and popup/popup.js. */
function openPopup(storage, browserName = 'chrome') {
  const doc = { activeElement: null };
  const element = () => ({
    textContent: '', handlers: {}, checked: false,
    addEventListener(type, h) { this.handlers[type] = h; },
    focus() { doc.activeElement = this; },
  });
  const els = {
    'auto-requeue-on': element(), 'auto-requeue-off': element(), version: element(),
    'reminder-size-full': element(), 'reminder-size-small': element(), 'reminder-size-hidden': element(),
  };
  // What each browser reports for an installed copy: Chrome a 32-letter ID,
  // Firefox the ID from the manifest.
  const runtime = browserName === 'firefox'
    ? { id: manifest.browser_specific_settings.gecko.id, getURL: (file) => 'moz-extension://0f0e0d0c-1111-2222-3333-444455556666/' + file }
    : { id: 'abcdefghijklmnopabcdefghijklmnop', getURL: (file) => 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/' + file };
  const bodyClasses = new Set();
  const keydownHandlers = [];
  Object.assign(doc, {
    getElementById: (id) => els[id] ?? null,
    addEventListener(type, h) { if (type === 'keydown') keydownHandlers.push(h); },
    body: { classList: { add: (c) => bodyClasses.add(c), contains: (c) => bodyClasses.has(c) } },
  });
  const context = vm.createContext({
    chrome: { ...storage.api, runtime: { ...runtime, getManifest: () => manifest } },
    document: doc,
  });
  for (const file of ['shared/settings.js', 'popup/popup.js']) {
    vm.runInContext(sourceOf(file), context, { filename: file });
  }
  const [onChoice, offChoice] = [els['auto-requeue-on'], els['auto-requeue-off']];
  /** Picks a choice the way a browser does for radio buttons: the other one is unpicked, and only a real change is announced. */
  const choose = (on) => {
    const [picked, other] = on ? [onChoice, offChoice] : [offChoice, onChoice];
    if (picked.checked) return;
    picked.checked = true; other.checked = false;
    picked.handlers.change();
  };
  const sizeChoices = { full: els['reminder-size-full'], small: els['reminder-size-small'], hidden: els['reminder-size-hidden'] };
  return {
    /** Which note size is shown as in force. */
    get size() { const picked = Object.entries(sizeChoices).filter(([, c]) => c.checked).map(([name]) => name); return picked.length === 1 ? picked[0] : `unclear (${picked.join(',')})`; },
    /** Picks a note size the way a browser does for radio buttons. */
    chooseSize(name) {
      if (sizeChoices[name].checked) return;
      Object.values(sizeChoices).forEach((c) => { c.checked = false; });
      sizeChoices[name].checked = true;
      sizeChoices[name].handlers.change();
    },
    get on() { return onChoice.checked; },
    /** Which choice is shown as in force, or 'hidden' while the saved setting is still being read. */
    get label() { return !bodyClasses.has('ready') ? 'hidden' : onChoice.checked === offChoice.checked ? 'unclear' : onChoice.checked ? 'On' : 'Off'; },
    get version() { return els.version.textContent; },
    get storePage() { return els.version.href; },
    get showsFocus() { return bodyClasses.has('keyboard'); },
    get focusOn() { return doc.activeElement === onChoice ? 'On' : doc.activeElement === offChoice ? 'Off' : 'elsewhere'; },
    choose,
    /** Picks whichever choice is not in force. */
    press() { choose(!onChoice.checked); },
    /** Presses a key with the focus where it is, or on the version link; says whether the browser may act on it. */
    key(name, focusOn) {
      if (focusOn) doc.activeElement = els[focusOn];
      let moves = true;
      keydownHandlers.forEach((h) => h({ key: name, preventDefault() { moves = false; } }));
      return moves;
    },
  };
}

/** The background script, loaded the way the manifest tells each browser to. */
function openBackground(storage, browserName = 'chrome', { relay = null, service = null } = {}) {
  const calls = { icon: [], title: [] };
  const wake = { startup: [], installed: [], message: [] };
  const api = {
    ...storage.api,
    action: {
      setIcon: (details) => { calls.icon.push(details.path); return Promise.resolve(); },
      setTitle: (details) => { calls.title.push(details.title); return Promise.resolve(); },
    },
    runtime: {
      onStartup: { addListener: (l) => wake.startup.push(l) },
      onInstalled: { addListener: (l) => wake.installed.push(l) },
      onMessage: { addListener: (l) => wake.message.push(l) },
    },
  };
  const sandbox = { chrome: api, AbortSignal, fetch: service ? service.fetch : () => Promise.reject(new Error('no network in this test')) };
  const context = vm.createContext(sandbox);
  const ran = [];
  const run = (file) => { ran.push(path.posix.normalize(file)); vm.runInContext(sourceOf(path.posix.normalize(file), { relay }), context, { filename: file }); };
  if (browserName === 'firefox') {
    // An event page: every file in "scripts", in order, and no importScripts.
    manifest.background.scripts.forEach(run);
  } else {
    // A service worker: the one file, which may pull in others relative to itself.
    const worker = manifest.background.service_worker;
    sandbox.importScripts = (...files) => files.forEach((f) => run(path.posix.join(path.posix.dirname(worker), f)));
    run(worker);
  }
  const last = (list) => list[list.length - 1];
  return {
    calls, ran,
    /** Sends a message the way a page script does, and resolves to the answer (undefined if nobody answers). */
    deliver(message) {
      return new Promise((resolve) => {
        const later = wake.message.map((l) => l(message, { id: 'this-extension' }, resolve));
        if (!later.includes(true)) resolve(undefined);
      });
    },
    get icon() { const p = last(calls.icon); return p ? (p[16].includes('off') ? 'grey' : 'orange') : 'never set'; },
    get iconFiles() { return calls.icon.flatMap((p) => Object.values(p)); },
    get title() { return last(calls.title); },
    browserStarts() { wake.startup.forEach((l) => l()); },
    installed() { wake.installed.forEach((l) => l({ reason: 'install' })); },
    get wakesOn() { return `${wake.startup.length} startup, ${wake.installed.length} installed`; },
    get listensForMessages() { return wake.message.length; },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const ROOM = '/en/cs2/room/1-0a1b2c3d-1111-2222-3333-444455556666';
const results = [];
function expect(name, actual, wanted) {
  const ok = actual === wanted;
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} (got ${actual}, wanted ${wanted})`);
}

(async () => {
  // 1. On by default: a dodge is requeued with nothing ever saved. Switched off: nothing.
  {
    const storage = fakeStorage();
    const tab = openTab(storage, ROOM);
    await settle();
    expect('on by default: the page is being watched', tab.observers.length, 1);
    tab.state = 'connecting'; tab.mutate();
    expect('on by default: the reminder shows', tab.reminderShown, true);
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('on by default: one click on a dodge', tab.clicks, 1);

    const offStorage = fakeStorage();
    await offStorage.api.storage.local.set({ autoRequeue: false });
    const offTab = openTab(offStorage, ROOM);
    await settle();
    expect('switched off: nothing is watching the page', offTab.observers.length, 0);
    offTab.state = 'connecting'; offTab.mutate();
    offTab.state = 'cancelled'; offTab.button = offTab.makeButton(); offTab.mutate();
    expect('switched off: no click on a dodge', offTab.clicks, 0);
    const offPopup = openPopup(offStorage);
    await settle();
    expect('switched off: a saved Off is kept, not replaced by the default', offPopup.label, 'Off');
  }

  // 2. On: live -> cancelled presses the button exactly once.
  {
    const storage = fakeStorage();
    const popup = openPopup(storage);
    const tab = openTab(storage, ROOM);
    await settle();
    expect('popup shows On when nothing has been saved', popup.on, true);
    expect('popup shows the word On', popup.label, 'On');
    expect('popup shows the manifest version', popup.version, 'v' + manifest.version);
    popup.press();
    expect('pressing the item shows Off straight away', popup.label, 'Off');
    await settle();
    expect('pressing the popup item stops the watcher in the open tab', tab.observers.length, 0);
    popup.press();
    expect('pressing it again shows On', popup.label, 'On');
    await settle();
    expect('and starts the watcher again', tab.observers.length, 1);
    tab.state = 'connecting'; tab.mutate();
    expect('on: no click during the connect countdown', tab.clicks, 0);
    tab.state = 'cancelled'; tab.mutate();
    expect('on: no click before the queue button exists', tab.clicks, 0);
    tab.button = tab.makeButton(true); tab.mutate();
    expect('on: no click while the queue button is disabled', tab.clicks, 0);
    tab.button.disabled = false; tab.mutate();
    expect('on: one click once the button is ready', tab.clicks, 1);
    tab.mutate(); tab.mutate();
    expect('on: no second click for the same match', tab.clicks, 1);

    const reopened = openPopup(storage);
    await settle();
    expect('popup reopened shows the saved setting (on)', reopened.on, true);

    popup.press();
    await settle();
    expect('switching off afterwards stops the watcher', tab.observers.length, 0);
  }

  // 3. On: opening a room that is already cancelled does nothing.
  {
    const storage = fakeStorage();
    await storage.api.storage.local.set({ autoRequeue: true });
    const tab = openTab(storage, ROOM);
    tab.state = 'cancelled'; tab.button = tab.makeButton();
    await settle();
    tab.mutate();
    expect('already-cancelled room: no click', tab.clicks, 0);
  }

  // 4. Switched off during the match and back on after the dodge: no click.
  {
    const storage = fakeStorage();
    await storage.api.storage.local.set({ autoRequeue: true });
    const tab = openTab(storage, ROOM);
    await settle();
    tab.state = 'connecting'; tab.mutate();
    await storage.api.storage.local.set({ autoRequeue: false });
    await settle();
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    await storage.api.storage.local.set({ autoRequeue: true });
    await settle();
    tab.mutate();
    expect('switched on only after the dodge: no click', tab.clicks, 0);
  }

  // 5. On, but not on a match room: no click.
  {
    const storage = fakeStorage();
    await storage.api.storage.local.set({ autoRequeue: true });
    const tab = openTab(storage, '/en/matchmaking');
    await settle();
    tab.state = 'connecting'; tab.mutate();
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('not a match room: no click', tab.clicks, 0);
  }

  // 6. Two dodges in a row in the same tab: one click each.
  {
    const storage = fakeStorage();
    await storage.api.storage.local.set({ autoRequeue: true });
    const tab = openTab(storage, ROOM);
    await settle();
    tab.state = 'connecting'; tab.mutate();
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    tab.goTo('/en/cs2/room/1-ffffffff-9999-8888-7777-666655554444');
    tab.state = 'connecting'; tab.button = null; tab.mutate();
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('two dodged matches in one tab: two clicks', tab.clicks, 2);
  }

  // 7. The shipped page readers, on a page with none of FACEIT's components.
  {
    const storage = fakeStorage();
    const context = vm.createContext({
      chrome: storage.api,
      location: { pathname: ROOM + '/scoreboard' },
      document: fakeDocument({}, { querySelector: () => null }),
      MutationObserver: class { observe() {} disconnect() {} },
      setTimeout, clearTimeout,
    });
    for (const file of contentFiles) {
      vm.runInContext(sourceOf(file), context, { filename: file });
    }
    expect('shipped: match id is read from a room URL with a suffix',
      vm.runInContext('currentMatchId()', context), ROOM.split('/').pop());
    expect('shipped: no state on an unrelated page', vm.runInContext('readMatchState()', context), null);
    expect('shipped: no button on an unrelated page', vm.runInContext('findQueueButton()', context), null);
  }

  // 8. The reminder during the countdown, and skipping one match.
  {
    const OTHER = '/en/cs2/room/1-ffffffff-9999-8888-7777-666655554444';
    const storage = fakeStorage();
    await storage.api.storage.local.set({ autoRequeue: false });
    const tab = openTab(storage, ROOM);
    await settle();
    tab.state = 'connecting'; tab.mutate();
    expect('reminder: not shown while the extension is off', tab.reminderShown, false);

    await storage.api.storage.local.set({ autoRequeue: true });
    await settle();
    expect('reminder: shown during the countdown once it is on', tab.reminderShown, true);
    expect('reminder: says it will requeue you', tab.reminderWords(),
      'Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue.');
    expect('reminder: offers to skip this match', tab.reminderAction(), 'Skip this match');

    tab.pressReminder();
    expect('skip: the wording changes at once', tab.reminderWords(), 'Don’t Miss Queue won’t requeue you after this match.');
    expect('skip: the button becomes Undo', tab.reminderAction(), 'Undo');
    await settle();
    const saved = await storage.api.storage.local.get({ skippedMatchId: null, autoRequeue: null });
    expect('skip: the match is saved', saved.skippedMatchId, ROOM.split('/').pop());
    expect('skip: the extension itself stays on', saved.autoRequeue, true);

    const reloaded = openTab(storage, ROOM);
    await settle();
    reloaded.state = 'connecting'; reloaded.mutate();
    expect('skip: survives a reload of the page', reloaded.reminderAction(), 'Undo');

    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('skip: reminder goes when the countdown ends', tab.reminderShown, false);
    expect('skip: no click when the skipped match is dodged', tab.clicks, 0);

    tab.goTo(OTHER);
    tab.state = 'connecting'; tab.button = null; tab.mutate();
    expect('skip: the next match is armed again', tab.reminderAction(), 'Skip this match');
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('skip: the next match is requeued as usual', tab.clicks, 1);

    reloaded.pressReminder();
    expect('undo: the wording goes back', reloaded.reminderAction(), 'Skip this match');
    await settle();
    reloaded.state = 'cancelled'; reloaded.button = reloaded.makeButton(); reloaded.mutate();
    expect('undo: the match is requeued after all', reloaded.clicks, 1);

    const third = openTab(storage, ROOM);
    await settle();
    third.state = 'connecting'; third.mutate();
    expect('reminder: shown in a fresh tab', third.reminderShown, true);
    await storage.api.storage.local.set({ autoRequeue: false });
    await settle();
    expect('reminder: goes when the extension is switched off', third.reminderShown, false);
  }

  // The popup's title links to the extension's own store page, and Tab shows
  // the focus without stepping past the item the first time.
  {
    const inChrome = openPopup(fakeStorage());
    await settle();
    expect('store link in Chrome', inChrome.storePage, 'https://chromewebstore.google.com/detail/abcdefghijklmnopabcdefghijklmnop');
    const inFirefox = openPopup(fakeStorage(), 'firefox');
    await settle();
    expect('store link in Firefox', inFirefox.storePage, 'https://addons.mozilla.org/firefox/addon/dontmissq%40faceit-plugins/');

    expect('keys: focus not shown before Tab', inChrome.showsFocus, false);
    expect('keys: another key does not show it', (inChrome.key('Enter'), inChrome.showsFocus), false);
    expect('keys: first Tab stays on the item', inChrome.key('Tab'), false);
    expect('keys: and shows the focus', inChrome.showsFocus, true);
    expect('keys: second Tab moves on', inChrome.key('Tab'), true);
    expect('keys: first Tab from the title moves on', inFirefox.key('Tab', 'version'), true);
  }

  // The toolbar icon follows the setting, in both browsers.
  for (const browserName of ['chrome', 'firefox']) {
    const storage = fakeStorage();
    const background = openBackground(storage, browserName);
    await settle();
    expect(`toolbar icon (${browserName}): orange when nothing has been saved`, background.icon, 'orange');
    expect(`toolbar icon (${browserName}): tooltip says on`, background.title, "Don't Miss Queue: on");
    expect(`toolbar icon (${browserName}): woken at browser start and at install`, background.wakesOn, '1 startup, 1 installed');
    const popup = openPopup(storage, browserName);
    await settle();
    popup.press();
    await settle();
    expect(`toolbar icon (${browserName}): grey once the popup switches it off`, background.icon, 'grey');
    expect(`toolbar icon (${browserName}): tooltip says off`, background.title, "Don't Miss Queue: off");
    popup.press();
    await settle();
    expect(`toolbar icon (${browserName}): orange again when switched back on`, background.icon, 'orange');
    popup.press();
    await settle();
    // The browser restarts: a new background, with Off already saved.
    const afterRestart = openBackground(storage, browserName);
    await settle();
    expect(`toolbar icon (${browserName}): grey after a restart with Off saved`, afterRestart.icon, 'grey');
    const setsBefore = afterRestart.calls.icon.length;
    afterRestart.browserStarts();
    await settle();
    expect(`toolbar icon (${browserName}): set again when the browser starts`, afterRestart.calls.icon.length > setsBefore && afterRestart.icon, 'grey');
    const missing = [...new Set([...background.iconFiles, ...afterRestart.iconFiles])].filter((f) => !fs.existsSync(path.join(root, f)));
    expect(`toolbar icon (${browserName}): every icon file it asks for exists`, missing.join(', '), '');
  }
  {
    const files = [manifest.background.service_worker, ...manifest.background.scripts];
    expect('manifest: background files exist', files.filter((f) => !fs.existsSync(path.join(root, f))).join(', '), '');
    expect('manifest: no new permissions', JSON.stringify(manifest.permissions), '["storage"]');
    const reopenedOff = fakeStorage();
    await reopenedOff.api.storage.local.set({ autoRequeue: false });
    const popup = openPopup(reopenedOff);
    expect('popup: name hidden until the saved setting has been read', popup.label, 'hidden');
    await settle();
    expect('popup: then shown as off', popup.label, 'Off');
  }

  // Both choices in view: picking one saves it, picking it again changes nothing.
  {
    const storage = fakeStorage();
    const popup = openPopup(storage);
    await settle();
    expect('popup: keyboard starts on the choice in force', popup.focusOn, 'On');
    let saves = 0;
    storage.api.storage.onChanged.addListener(() => { saves += 1; });
    popup.choose(true);
    await settle();
    expect('popup: picking the choice already in force saves nothing', saves, 0);
    popup.choose(false);
    await settle();
    expect('popup: picking Off saves once and shows Off', `${saves} ${popup.label}`, '1 Off');
    popup.choose(false);
    await settle();
    expect('popup: picking Off again saves nothing', saves, 1);
    const reopened = openPopup(storage);
    await settle();
    expect('popup: reopened with Off saved, keyboard starts on Off', `${reopened.label} ${reopened.focusOn}`, 'Off Off');
    expect('popup: a first arrow key is left to the browser, and shows the keyboard', `${reopened.key('ArrowLeft')} ${reopened.showsFocus}`, 'true true');
  }


  // ------------------------------------------------------------------
  // The note's sizes, picked in the popup.
  {
    const storage = fakeStorage();
    const popup = openPopup(storage);
    const tab = openTab(storage, ROOM);
    await settle();
    expect('size: Small when nothing has been saved', popup.size, 'small');
    tab.state = 'connecting'; tab.mutate();
    expect('size as installed: the small note, the button alone', tab.note(), 'small: [Skip this match]');
    expect('size as installed: nothing has been saved yet', (await storage.api.storage.local.get({ reminderSize: null })).reminderSize, null);

    popup.chooseSize('full');
    await settle();
    expect('size: picking Full saves it', (await storage.api.storage.local.get({ reminderSize: null })).reminderSize, 'full');
    expect('size full: applies at once, the sentence and the button', tab.note(), 'full: Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue. [Skip this match]');

    popup.chooseSize('small');
    await settle();
    expect('size: picking Small saves it', (await storage.api.storage.local.get({ reminderSize: null })).reminderSize, 'small');
    expect('size small: applies at once, the button alone', tab.note(), 'small: [Skip this match]');

    // The fold arrow on the small note.
    expect('arrow: the full note had none; the small one has it, folded', `${(await (async () => { const full = openTab(fakeStorage({ reminderSize: 'full' }), ROOM); await settle(); full.state = 'connecting'; full.mutate(); return full.arrow(); })())} | ${tab.arrow()}`, 'no arrow | folded / Don’t Miss Queue: show the whole note / points down');
    tab.pressFold();
    expect('arrow pressed: the sentence is back, with the button', tab.note(), 'opened: Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue. [Skip this match]');
    expect('arrow pressed: it now offers to fold', tab.arrow(), 'open / Don’t Miss Queue: fold the note / points up');
    await settle();
    expect('arrow pressed: nothing is saved, the size is still Small', JSON.stringify(await storage.api.storage.local.get({ reminderSize: null, skippedMatchId: null })), '{"reminderSize":"small","skippedMatchId":null}');
    tab.mutate(); tab.mutate();
    expect('arrow pressed: it stays open while the page changes around it', tab.note().startsWith('opened: '), true);
    tab.pressReminder();
    expect('opened, Skip pressed: the skipped sentence, still open', tab.note(), 'opened: Don’t Miss Queue won’t requeue you after this match. [Undo]');
    tab.pressFold();
    expect('arrow pressed again: folded, and the button says Skipped', `${tab.note()} | ${tab.arrow()}`, 'small: [Skipped · Undo] | folded / Don’t Miss Queue: show the whole note / points down');
    tab.pressReminder();
    await settle();
    tab.pressFold();
    popup.chooseSize('full');
    await settle();
    expect('opened, then Full picked: the full note, no arrow', `${tab.note().startsWith('full: ')} ${tab.arrow()}`, 'true no arrow');
    popup.chooseSize('small');
    await settle();
    expect('back to Small: folded again', tab.note(), 'small: [Skip this match]');
    tab.pressFold();
    tab.state = null; tab.mutate();
    tab.state = 'connecting'; tab.mutate();
    expect('opened, then the countdown ends: the next countdown starts folded', tab.note(), 'small: [Skip this match]');

    tab.pressReminder();
    expect('size small: a skipped match says so on the button', tab.note(), 'small: [Skipped · Undo]');
    await settle();

    popup.chooseSize('hidden');
    await settle();
    expect('size hidden: a skipped match keeps the small note, so it can be undone', tab.note(), 'small: [Skipped · Undo]');
    tab.pressReminder();
    expect('size hidden: after Undo there is no note', tab.note(), 'none');
    await settle();
    const reopened = openPopup(storage);
    await settle();
    expect('size hidden: reopened popup shows Hidden, and auto requeue still On', `${reopened.size} ${reopened.label}`, 'hidden On');
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('size hidden: a dodge is still requeued', tab.clicks, 1);

    const fresh = openTab(storage, '/en/cs2/room/1-ffffffff-9999-8888-7777-666655554444');
    await settle();
    fresh.state = 'connecting'; fresh.mutate();
    expect('size hidden: no note in the next match', fresh.note(), 'none');
    reopened.chooseSize('full');
    await settle();
    expect('size: back to Full shows the whole note again', fresh.note().startsWith('full: Don’t Miss Queue is on.'), true);
    await storage.api.storage.local.set({ reminderSize: 'huge' });
    await settle();
    const confused = openPopup(storage);
    await settle();
    expect('size: a saved value nobody recognises counts as never saved, on the page and in the popup', `${fresh.note()} / ${confused.size}`, 'small: [Skip this match] / small');
  }

  // ------------------------------------------------------------------
  // Party skips. Each player below is a browser of their own: own storage,
  // own background script, one tab on the match room. They share FACEIT's
  // answers about the match and one relay.
  const RELAY = 'https://relay.test';
  const MATCH = ROOM.split('/').pop();
  const lineUp = () => [
    [['ana', 'party-1'], ['ben', 'party-1'], ['cy', 'party-1'], ['dee', 'party-dee'], ['eli', 'party-eli']],
    [['fay', 'party-2'], ['gus', 'party-2'], ['hal', 'party-hal'], ['ivy', 'party-ivy'], ['jo', 'party-jo']],
  ];
  const newWorld = (teams = lineUp()) => ({ service: fakeRelayService(), faceit: fakeFaceit(MATCH, teams) });
  const player = (me, world, storage = fakeStorage({ reminderSize: 'full' })) => {
    const background = openBackground(storage, 'chrome', { relay: RELAY, service: world.service });
    const tab = openTab(storage, ROOM, { relay: RELAY, background, faceit: world.faceit, me });
    return { me, storage, background, tab, saved: () => storage.api.storage.local.get({ skippedMatchId: null, skippedByParty: false, partySkipSeen: null }) };
  };
  const until = async (condition, ms = 600) => { const end = Date.now() + ms; while (!condition() && Date.now() < end) await settle(); return condition(); };
  const countdown = async (...players) => { await settle(); players.forEach((p) => { p.tab.state = 'connecting'; p.tab.mutate(); }); await settle(); await settle(); };
  const dodge = (p) => { p.tab.state = 'cancelled'; p.tab.button = p.tab.makeButton(); p.tab.mutate(); };
  const ARMED = 'Don’t Miss Queue is on. If this match is dodged, you’ll be put back in the queue.';
  const SKIPPED = 'Don’t Miss Queue won’t requeue you after this match.';
  const PARTY_SKIPPED = 'Don’t Miss Queue won’t requeue you after this match: your party skipped it.';

  // No relay address: nothing is asked of FACEIT or of the background script.
  {
    const world = newWorld();
    const storage = fakeStorage();
    const tab = openTab(storage, ROOM, { faceit: world.faceit, me: 'ana' });
    await settle();
    tab.state = 'connecting'; tab.mutate();
    tab.pressReminder();
    await settle(); await settle();
    expect('no relay address: FACEIT is not asked who is in the party', world.faceit.calls.length, 0);
    expect('no relay address: the background script is not asked for anything', tab.messages.length, 0);
    tab.pressReminder();
    tab.state = 'cancelled'; tab.button = tab.makeButton(); tab.mutate();
    expect('no relay address: a dodge is requeued without waiting', tab.clicks, 1);
  }

  // Queued alone: FACEIT is asked once, the relay never.
  {
    const world = newWorld();
    const dee = player('dee', world);
    await countdown(dee);
    expect('alone: FACEIT is asked who you are and who is in the match', world.faceit.calls.join(' '), `/api/users/v1/sessions/me /api/match/v2/match/${MATCH}`);
    dee.tab.pressReminder();
    await settle(); await settle();
    dee.tab.pressReminder();
    await settle();
    for (let i = 0; i < 5; i += 1) { dee.tab.mutate(); await settle(); }
    expect('alone: FACEIT is not asked again', world.faceit.calls.length, 2);
    expect('alone: the relay is never called, even on Skip', world.service.calls.length, 0);
    dodge(dee);
    expect('alone: a dodge is requeued without waiting', dee.tab.clicks, 1);
  }

  // A party of three, and others in the same match.
  {
    const world = newWorld();
    const [ana, ben, cy, dee, fay] = ['ana', 'ben', 'cy', 'dee', 'fay'].map((me) => player(me, world));
    await countdown(ana, ben, cy, dee, fay);
    await until(() => world.service.count('GET') >= 4);
    expect('party: nothing is passed on before anyone presses', [ana, ben, cy, fay].map((p) => p.tab.reminderAction()).join(','), 'Skip this match,Skip this match,Skip this match,Skip this match');
    expect('party: no press, so nothing is stored on the relay', world.service.codes.length, 0);

    ana.tab.pressReminder();
    expect('party: the one who pressed sees it at once', ana.tab.note(), `full: ${SKIPPED} [Undo]`);
    await until(() => ben.tab.reminderAction() === 'Undo' && cy.tab.reminderAction() === 'Undo');
    expect('party: a party member’s note changes to skipped by the party', ben.tab.note(), `full: ${PARTY_SKIPPED} [Undo]`);
    expect('party: and so does the third member’s', cy.tab.note(), `full: ${PARTY_SKIPPED} [Undo]`);
    expect('party: saved for the member as a party skip', JSON.stringify((({ skippedMatchId, skippedByParty }) => ({ skippedMatchId, skippedByParty }))(await ben.saved())), JSON.stringify({ skippedMatchId: MATCH, skippedByParty: true }));
    expect('party: one press was sent', world.service.count('POST'), 1);
    for (let i = 0; i < 8; i += 1) await settle();
    expect('party: the one who pressed still reads as their own skip', ana.tab.note(), `full: ${SKIPPED} [Undo]`);
    expect('party: saved for them as their own', (await ana.saved()).skippedByParty, false);
    expect('party: a solo player on the same team is untouched', dee.tab.reminderAction(), 'Skip this match');
    expect('party: the other team’s party is untouched', fay.tab.reminderAction(), 'Skip this match');

    const codesUsed = [...new Set(world.service.calls.map((c) => c.split('/').pop()))];
    expect('party: two parties in the room, two codes on the relay', codesUsed.length, 2);
    expect('party: each code is 64 letters and digits', codesUsed.every((c) => /^[0-9a-f]{64}$/.test(c)), true);
    expect('party: no call carries the match, a party or a player', world.service.calls.some((c) => /1-0a1b2c3d|party-|ana|ben|fay/.test(c)), false);
    expect('party: calls go to the relay address and nowhere else', world.service.calls.every((c) => /^(GET|POST) https:\/\/relay\.test\/v1\/skip\/[0-9a-f]{64}$/.test(c)), true);
    expect('party: calls carry no cookies, no page address, and are not cached', `${world.service.lastOptions.credentials} ${world.service.lastOptions.referrerPolicy} ${world.service.lastOptions.cache}`, 'omit no-referrer no-store');

    [ana, ben, cy, dee, fay].forEach(dodge);
    await until(() => fay.tab.clicks === 1 && dee.tab.clicks === 1);
    for (let i = 0; i < 8; i += 1) await settle();
    expect('party: on the dodge none of the three presses Play', `${ana.tab.clicks} ${ben.tab.clicks} ${cy.tab.clicks}`, '0 0 0');
    expect('party: everyone else is requeued as usual', `${dee.tab.clicks} ${fay.tab.clicks}`, '1 1');
  }

  // Undo is your own. A skip you undid does not come back; a new press does.
  {
    const world = newWorld();
    const [ana, ben] = ['ana', 'ben'].map((me) => player(me, world));
    await countdown(ana, ben);
    ana.tab.pressReminder();
    await until(() => ben.tab.reminderAction() === 'Undo');
    ben.tab.pressReminder();
    expect('undo: the member is armed again at once', ben.tab.note(), `full: ${ARMED} [Skip this match]`);
    const asked = world.service.count('GET');
    await until(() => world.service.count('GET') >= asked + 6);
    expect('undo: the same party skip does not come back', ben.tab.reminderAction(), 'Skip this match');
    expect('undo: the one who pressed Skip is still skipped', ana.tab.note(), `full: ${SKIPPED} [Undo]`);
    expect('undo: nothing was sent for the undo', world.service.count('POST'), 1);

    const benReloaded = player('ben', world, ben.storage);
    await countdown(benReloaded);
    const askedAgain = world.service.count('GET');
    await until(() => world.service.count('GET') >= askedAgain + 6);
    expect('undo: it stays undone after a reload of the page', benReloaded.tab.reminderAction(), 'Skip this match');

    ana.tab.pressReminder();
    await settle();
    expect('undo by the one who pressed: only their own note changes', `${ana.tab.reminderAction()} / ${world.service.count('POST')} sent`, 'Skip this match / 1 sent');
    ana.tab.pressReminder();
    await until(() => ben.tab.reminderAction() === 'Undo');
    expect('a new press reaches the party again', `${ben.tab.note()} / ${world.service.count('POST')} sent`, `full: ${PARTY_SKIPPED} [Undo] / 2 sent`);
    ben.tab.pressReminder();
    await settle();
    ben.tab.pressReminder();
    await until(() => world.service.count('POST') === 3);
    expect('a member who then skips too reads as their own skip', ben.tab.note(), `full: ${SKIPPED} [Undo]`);
    for (let i = 0; i < 8; i += 1) await settle();
    expect('…and the first presser is not relabelled by it', ana.tab.note(), `full: ${SKIPPED} [Undo]`);
  }

  // A tab in the background does not ask, and the dodge asks one last time.
  {
    const world = newWorld();
    const [ana, ben, cy] = ['ana', 'ben', 'cy'].map((me) => player(me, world));
    await countdown(ana, ben, cy);
    ben.tab.setHidden(true); cy.tab.setHidden(true); ana.tab.setHidden(true);
    await settle(); await settle(); await settle();
    const asked = world.service.count('GET');
    for (let i = 0; i < 10; i += 1) await settle();
    expect('background tab: the relay is not asked while nobody is looking', world.service.count('GET'), asked);
    ana.tab.setHidden(false);
    ana.tab.pressReminder();
    await until(() => world.service.count('POST') === 1);
    ana.tab.setHidden(true);
    for (let i = 0; i < 10; i += 1) await settle();
    expect('background tab: so the skip has not arrived yet', ben.tab.reminderAction(), 'Skip this match');

    cy.tab.setHidden(false);
    await until(() => cy.tab.reminderAction() === 'Undo');
    expect('coming back to the tab asks at once', cy.tab.note(), `full: ${PARTY_SKIPPED} [Undo]`);

    dodge(ben);
    expect('dodge in a background tab: Play is not pressed before the relay is asked', ben.tab.clicks, 0);
    for (let i = 0; i < 40; i += 1) { await settle(); ben.tab.mutate(); }
    expect('dodge in a background tab: the party’s skip is found and Play is left alone', ben.tab.clicks, 0);
    expect('…and it is saved as a party skip', (await ben.saved()).skippedByParty, true);
  }

  // The last look when nobody skipped, and when the relay is slow or gone.
  {
    const world = newWorld();
    const [ben, cy, gus] = ['ben', 'cy', 'gus'].map((me) => player(me, world));
    await countdown(ben, cy, gus);
    [ben, cy, gus].forEach((p) => p.tab.setHidden(true)); // so the only calls from here on are last looks
    for (let i = 0; i < 6; i += 1) await settle();
    const asked = world.service.count('GET');
    dodge(ben);
    const clicksAtOnce = ben.tab.clicks;
    const started = Date.now();
    await until(() => ben.tab.clicks === 1);
    expect('last look: Play is not pressed until the relay has been asked', `${clicksAtOnce} at once, asked ${world.service.count('GET') - asked} time first`, '0 at once, asked 1 time first');
    expect('last look: nobody skipped, so Play is pressed as soon as the answer is in', `${ben.tab.clicks} click, within ${Date.now() - started < 60 ? '60ms' : (Date.now() - started) + 'ms'}`, '1 click, within 60ms');
    for (let i = 0; i < 6; i += 1) { ben.tab.mutate(); await settle(); }
    expect('last look: and only once', ben.tab.clicks, 1);

    world.service.mode = 'hung';
    const hungAt = Date.now();
    dodge(cy);
    await settle();
    expect('relay not answering: Play waits at first', cy.tab.clicks, 0);
    await until(() => cy.tab.clicks === 1, 1000);
    const waited = Date.now() - hungAt;
    expect('relay not answering: Play is pressed anyway once the wait is up', `${cy.tab.clicks} click, ${waited >= 100 && waited < 300 ? 'after the wait' : waited + 'ms'}`, '1 click, after the wait');

    world.service.mode = 'down';
    const downAt = Date.now();
    dodge(gus);
    await until(() => gus.tab.clicks === 1);
    expect('relay unreachable: Play is pressed straight away', `${gus.tab.clicks} click, ${Date.now() - downAt < 60 ? 'no wait' : (Date.now() - downAt) + 'ms'}`, '1 click, no wait');
  }

  // A press the relay didn't get is tried again; an undone one is not.
  {
    const world = newWorld();
    const [ana, ben] = ['ana', 'ben'].map((me) => player(me, world));
    await countdown(ana, ben);
    world.service.mode = 'down';
    ana.tab.pressReminder();
    await until(() => world.service.count('POST') >= 1);
    expect('relay unreachable on Skip: your own note still changes', ana.tab.note(), `full: ${SKIPPED} [Undo]`);
    world.service.mode = 'up';
    await until(() => ben.tab.reminderAction() === 'Undo');
    expect('…and the press is sent again once the relay is back', ben.tab.note(), `full: ${PARTY_SKIPPED} [Undo]`);

    const other = newWorld();
    const [fay, gus] = ['fay', 'gus'].map((me) => player(me, other));
    await countdown(fay, gus);
    other.service.mode = 'down';
    fay.tab.pressReminder();
    await until(() => other.service.count('POST') >= 1);
    fay.tab.pressReminder();
    const sent = other.service.count('POST');
    other.service.mode = 'up';
    const asked = other.service.count('GET');
    await until(() => other.service.count('GET') >= asked + 6);
    expect('a press undone before the relay heard of it is not sent later', `${other.service.count('POST') - sent} more, ${gus.tab.reminderAction()}`, '0 more, Skip this match');
  }

  // When FACEIT doesn't answer, or has no party to give.
  {
    const flaky = newWorld();
    flaky.faceit.failing = 2;
    const [ana, ben] = ['ana', 'ben'].map((me) => player(me, flaky));
    await countdown(ana);
    await until(() => flaky.service.count('GET') >= 1);
    expect('FACEIT failing twice: asked again, and the third answer is used', flaky.service.count('GET') >= 1, true);
    await countdown(ben);
    ana.tab.pressReminder();
    await until(() => ben.tab.reminderAction() === 'Undo');
    expect('…so the party skip still works', ben.tab.reminderAction(), 'Undo');

    const broken = newWorld();
    broken.faceit.failing = 99;
    const cy = player('cy', broken);
    await countdown(cy);
    await until(() => broken.faceit.calls.length >= 3);
    for (let i = 0; i < 10; i += 1) await settle();
    expect('FACEIT never answering: asked three times, then left alone', broken.faceit.calls.length, 3);
    expect('…the relay is never called', broken.service.calls.length, 0);
    dodge(cy);
    await until(() => cy.tab.clicks === 1);
    expect('…and a dodge is still requeued', cy.tab.clicks, 1);

    const tournament = newWorld([[['ana'], ['ben'], ['cy'], ['dee'], ['eli']], [['fay'], ['gus'], ['hal'], ['ivy'], ['jo']]]);
    const inTournament = player('ana', tournament);
    await countdown(inTournament);
    inTournament.tab.pressReminder();
    for (let i = 0; i < 10; i += 1) await settle();
    expect('a match with no parties (a tournament): the relay is never called', tournament.service.calls.length, 0);

    const watched = newWorld();
    const watcher = player('zed', watched);
    await countdown(watcher);
    for (let i = 0; i < 10; i += 1) await settle();
    expect('watching someone else’s match: the relay is never called', watched.service.calls.length, 0);

    const off = newWorld();
    const offStorage = fakeStorage({ autoRequeue: false });
    const switchedOff = player('ana', off, offStorage);
    await countdown(switchedOff);
    for (let i = 0; i < 10; i += 1) await settle();
    expect('extension switched off: FACEIT and the relay are both left alone', `${off.faceit.calls.length} ${off.service.calls.length}`, '0 0');

    // Switched off in the middle of a countdown, with a question to the relay still on its way.
    const late = newWorld();
    const [lateAna, lateBen] = ['ana', 'ben'].map((me) => player(me, late));
    await countdown(lateAna, lateBen);
    lateBen.tab.setHidden(true);
    for (let i = 0; i < 6; i += 1) await settle();
    lateAna.tab.pressReminder();
    await until(() => late.service.count('POST') === 1);
    lateAna.tab.setHidden(true);
    for (let i = 0; i < 6; i += 1) await settle();
    late.service.mode = 'held';
    lateBen.tab.setHidden(false); // asks at once, and the answer (the party's skip) is held back
    await until(() => late.service.held.length === 1);
    await lateBen.storage.api.storage.local.set({ autoRequeue: false });
    await settle();
    expect('switched off mid-countdown: the note goes', `${lateBen.tab.note()}, ${late.service.held.length} answer on its way`, 'none, 1 answer on its way');
    late.service.mode = 'up';
    late.service.release();
    for (let i = 0; i < 10; i += 1) await settle();
    expect('…and the answer arriving afterwards does not bring it back', lateBen.tab.note(), 'none');
    expect('…or get acted on: nothing is watching, nothing was saved as skipped', `${lateBen.tab.observers.length} ${(await lateBen.saved()).skippedMatchId}`, '0 null');
    const askedAfterOff = late.service.count('GET');
    for (let i = 0; i < 10; i += 1) await settle();
    expect('…and the relay is not asked again', late.service.count('GET'), askedAfterOff);

    const stale = newWorld();
    const orphan = player('ben', stale);
    await countdown(orphan);
    orphan.tab.orphaned = true; // the extension was reloaded under the open page
    dodge(orphan);
    await until(() => orphan.tab.clicks === 1);
    expect('extension reloaded under the page: a dodge is still requeued', orphan.tab.clicks, 1);
  }

  // The note's sizes with a party skip.
  {
    const world = newWorld();
    const benStorage = fakeStorage({ reminderSize: 'hidden' });
    const cyStorage = fakeStorage(); // as installed: Small
    const ana = player('ana', world), ben = player('ben', world, benStorage), cy = player('cy', world, cyStorage);
    await countdown(ana, ben, cy);
    expect('hidden: no note during the countdown', ben.tab.note(), 'none');
    expect('as installed (small): the button alone', cy.tab.note(), 'small: [Skip this match]');
    ana.tab.pressReminder();
    await until(() => ben.tab.reminderShown && cy.tab.reminderAction() === 'Undo');
    expect('hidden: a party skip brings up the small note, so it can be seen and undone', ben.tab.note(), 'small: [Skipped by your party · Undo]');
    ben.tab.pressFold();
    expect('hidden: that note has the arrow too, and opens to say what it is', ben.tab.note(), `opened: ${PARTY_SKIPPED} [Undo]`);
    ben.tab.pressFold();
    expect('small: a party skip says so on the button', cy.tab.note(), 'small: [Skipped by your party · Undo]');
    ben.tab.pressReminder();
    expect('hidden: Undo puts the note away again', ben.tab.note(), 'none');
    cy.tab.pressReminder(); await settle(); cy.tab.pressReminder();
    expect('small: your own skip reads Skipped', cy.tab.note(), 'small: [Skipped · Undo]');
  }

  // The background script's side of it.
  for (const browserName of ['chrome', 'firefox']) {
    const service = fakeRelayService();
    const background = openBackground(fakeStorage(), browserName, { relay: RELAY, service });
    expect(`background (${browserName}): listens for the page scripts`, background.listensForMessages, 1);
    expect(`background (${browserName}): loads the same files in the same order as the other browser`, background.ran.filter((f) => !f.endsWith('service-worker.js')).join(' '), manifest.background.scripts.join(' '));
    const code = 'ab'.repeat(32);
    expect(`background (${browserName}): a message that isn’t for the relay gets no answer`, await background.deliver({ somethingElse: true }), undefined);
    expect(`background (${browserName}): asks the relay and passes the answer on`, JSON.stringify(await background.deliver({ partyRelay: 'read', code })), '{"ok":true,"skippedAt":null}');
    const marked = await background.deliver({ partyRelay: 'mark', code });
    expect(`background (${browserName}): a press comes back with its time`, marked.ok && Number.isFinite(marked.skippedAt), true);
    expect(`background (${browserName}): which is then what a read gives`, (await background.deliver({ partyRelay: 'read', code })).skippedAt, marked.skippedAt);
    const before = service.calls.length;
    expect(`background (${browserName}): refuses anything that isn’t a code`, JSON.stringify(await background.deliver({ partyRelay: 'read', code: '../../somewhere-else' })), '{"ok":false}');
    expect(`background (${browserName}): …without calling out`, service.calls.length, before);
    service.mode = 'down';
    expect(`background (${browserName}): relay unreachable is answered, not thrown`, JSON.stringify(await background.deliver({ partyRelay: 'read', code })), '{"ok":false}');

    const noRelay = openBackground(fakeStorage(), browserName, { service });
    const callsBefore = service.calls.length;
    expect(`background (${browserName}): with no relay address nothing is called`, `${JSON.stringify(await noRelay.deliver({ partyRelay: 'mark', code }))} ${service.calls.length - callsBefore}`, '{"ok":false} 0');
  }
  {
    const shipped = fs.readFileSync(path.join(root, 'shared/relay-address.js'), 'utf8').match(/const PARTY_RELAY_URL = '([^']*)';/)[1];
    console.log(`      relay address as shipped: ${shipped === '' ? '(none: party skips are off)' : shipped}`);
    expect('relay address as shipped: empty, or https with no trailing slash', shipped === '' || /^https:\/\/[a-z0-9.-]+(\/[^\s]*[^\s/])?$/.test(shipped), true);
    // Firefox's declaration of what leaves the browser has to match: nothing without a relay, website activity with one.
    const declared = JSON.stringify(manifest.browser_specific_settings.gecko.data_collection_permissions.required);
    expect('manifest: what Firefox is told matches whether a relay is set', declared, shipped === '' ? '["none"]' : '["websiteActivity"]');
    const listed = (file) => manifest.content_scripts[0].js.includes(file);
    expect('manifest: the page scripts include the relay address and the party file', `${listed('shared/relay-address.js')} ${listed('content/party-skip.js')}`, 'true true');
    expect('manifest: every listed script exists', [...manifest.content_scripts[0].js, ...manifest.content_scripts[0].css].filter((f) => !fs.existsSync(path.join(root, f))).join(', '), '');
    expect('manifest: still only the storage permission, and no host permissions', `${JSON.stringify(manifest.permissions)} ${JSON.stringify(manifest.host_permissions ?? null)}`, '["storage"] null');
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
