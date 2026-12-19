// Runs on every faceit.com page. Switches each feature on or off to match the
// settings, when the page loads and again whenever they change.

const autoRequeue = createAutoRequeue();

function applySettings(settings) {
  autoRequeue.useSettings(settings);
  if (settings.autoRequeue) {
    autoRequeue.start();
  } else {
    autoRequeue.stop();
  }
}

loadSettings().then(applySettings);
onSettingsChanged(applySettings);
