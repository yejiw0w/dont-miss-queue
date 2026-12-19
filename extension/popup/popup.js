// The popup that opens from the toolbar icon. It shows each saved setting as
// a row of choices and saves the one that is picked. The scripts on faceit.com
// and the toolbar icon are listening for that change, so it takes effect
// without reloading anything.

const choice = (id) => document.getElementById(id);

// Each setting in the popup, with the saved value every choice stands for.
const settingChoices = {
  autoRequeue: [
    [true, choice('auto-requeue-on')],
    [false, choice('auto-requeue-off')],
  ],
  reminderSize: [
    ['full', choice('reminder-size-full')],
    ['small', choice('reminder-size-small')],
    ['hidden', choice('reminder-size-hidden')],
  ],
};

loadSettings().then((settings) => {
  for (const [setting, choices] of Object.entries(settingChoices)) {
    // A saved value that isn't one of the choices counts as never saved.
    const inForce = choices.find(([value]) => value === settings[setting])
      ?? choices.find(([value]) => value === DEFAULT_SETTINGS[setting]);
    inForce[1].checked = true;
  }
  // Only now are the name and the choices shown, so neither ever appears in
  // the wrong state.
  document.body.classList.add('ready');
  // The keyboard starts on the first setting's choice in force: an arrow key
  // switches it.
  settingChoices.autoRequeue.find(([, input]) => input.checked)[1].focus();
});

for (const [setting, choices] of Object.entries(settingChoices)) {
  for (const [value, input] of choices) {
    input.addEventListener('change', () => {
      if (input.checked) {
        saveSettings({ [setting]: value });
      }
    });
  }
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
  const onAChoice = Object.values(settingChoices).flat().some(([, input]) => input === document.activeElement);
  if (event.key === 'Tab' && onAChoice) {
    event.preventDefault();
  }
});
