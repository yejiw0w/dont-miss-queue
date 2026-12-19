// The popup that opens from the toolbar icon. Its one line, the extension's
// name, is the switch: it shows the saved setting and saves it again when
// pressed. The scripts on faceit.com and the toolbar icon are listening for
// that change, so it takes effect without reloading anything.

const autoRequeueSwitch = document.getElementById('auto-requeue');

function showAutoRequeue(on) {
  autoRequeueSwitch.setAttribute('aria-checked', String(on));
}

loadSettings().then((settings) => {
  showAutoRequeue(settings.autoRequeue);
  // Only now is the name shown, so it never appears in the wrong state first.
  document.body.classList.add('ready');
});

autoRequeueSwitch.addEventListener('click', () => {
  const on = autoRequeueSwitch.getAttribute('aria-checked') !== 'true';
  showAutoRequeue(on);
  saveSettings({ autoRequeue: on });
  // Pointing at the switch previews what a press will do (see popup.css). The
  // pointer is still there just after a press, so that preview is held back
  // until it has left: otherwise switching off would at once look switched on.
  if (autoRequeueSwitch.matches(':hover')) {
    autoRequeueSwitch.classList.add('settled');
  }
});

autoRequeueSwitch.addEventListener('pointerleave', () => {
  autoRequeueSwitch.classList.remove('settled');
});

// The version number links to this extension's own page in the store it was
// installed from. A store finds the page from the extension's ID, so nothing
// is written down here. A copy loaded by hand has an ID the store has never
// heard of, and lands on the store's "not found" page instead.
const version = document.getElementById('version');
const inFirefox = extensionApi.runtime.getURL('').startsWith('moz-extension:');
version.textContent = `v${extensionApi.runtime.getManifest().version}`;
version.href = inFirefox
  ? `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(extensionApi.runtime.id)}/`
  : `https://chromewebstore.google.com/detail/${extensionApi.runtime.id}`;

// Let Tab underline whatever has focus, but only once Tab has been used. The
// name has focus from the start (so Space or Enter switches it straight away),
// which means the first Tab would otherwise step past it without ever showing
// it. So the first Tab only shows where the focus already is.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || document.body.classList.contains('keyboard')) {
    return;
  }
  document.body.classList.add('keyboard');
  if (document.activeElement === autoRequeueSwitch) {
    event.preventDefault();
  }
});
