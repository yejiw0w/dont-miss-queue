// Keeps the toolbar icon in step with the setting: orange while auto requeue
// is on, grey while it is off, so you can tell from the toolbar without
// opening the popup. The icon's tooltip says the same in words.

const TOOLBAR_ICONS = {
  on: { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png' },
  off: { 16: '/icons/icon-off-16.png', 32: '/icons/icon-off-32.png' },
};

function showOnToolbar(settings) {
  const on = settings.autoRequeue;
  extensionApi.action.setIcon({ path: on ? TOOLBAR_ICONS.on : TOOLBAR_ICONS.off });
  extensionApi.action.setTitle({ title: `Don't Miss Queue: ${on ? 'on' : 'off'}` });
}

function refreshToolbar() {
  loadSettings().then(showOnToolbar);
}

// The browser goes back to the orange icon from the manifest when it restarts,
// and this script only runs when something wakes it. So the icon is set every
// time the script starts, every time a setting changes, and when the browser
// starts or the extension is installed or updated. Listening for those last
// two is what gets this script woken at those moments.
onSettingsChanged(showOnToolbar);
extensionApi.runtime.onStartup.addListener(refreshToolbar);
extensionApi.runtime.onInstalled.addListener(refreshToolbar);
refreshToolbar();
