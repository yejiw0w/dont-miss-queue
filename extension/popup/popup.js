// The popup that opens from the toolbar icon. It shows the saved setting as
// two choices, On and Off, and saves the one that is picked. The scripts on
// faceit.com and the toolbar icon are listening for that change, so it takes
// effect without reloading anything.

const autoRequeueChoices = {
  true: document.getElementById('auto-requeue-on'),
  false: document.getElementById('auto-requeue-off'),
};

loadSettings().then((settings) => {
  const current = autoRequeueChoices[settings.autoRequeue];
  current.checked = true;
  // Only now are the name and the choices shown, so neither ever appears in
  // the wrong state.
  document.body.classList.add('ready');
  // The keyboard starts on the choice in force: an arrow key switches it.
  current.focus();
});

for (const [value, choice] of Object.entries(autoRequeueChoices)) {
  choice.addEventListener('change', () => {
    if (choice.checked) {
      saveSettings({ autoRequeue: value === 'true' });
    }
  });
}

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

// Note that the keyboard is in use once Tab or an arrow key has been pressed,
// so the stylesheet can show where it is. A choice has focus from the start,
// which means the first Tab would otherwise step past it. So the first Tab
// stays where the focus already is. A first arrow key is left alone: it
// switches the choice.
document.addEventListener('keydown', (event) => {
  const moves = event.key === 'Tab' || event.key.startsWith('Arrow');
  if (!moves || document.body.classList.contains('keyboard')) {
    return;
  }
  document.body.classList.add('keyboard');
  if (event.key === 'Tab' && Object.values(autoRequeueChoices).includes(document.activeElement)) {
    event.preventDefault();
  }
});
