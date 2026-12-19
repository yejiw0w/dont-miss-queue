// The extension's settings, shared by the popup and the scripts that run on
// faceit.com. Settings are kept in the browser's extension storage, so they
// survive restarts and every open FACEIT tab sees a change straight away.

// Firefox calls the extension API `browser`, Chrome calls it `chrome`.
const extensionApi = globalThis.browser ?? globalThis.chrome;

// Everything the extension saves. A new feature gets a new line here.
// These are the values used until you change one; a choice you have already
// made in the popup stays as it is.
const DEFAULT_SETTINGS = {
  autoRequeue: true,

  // How much of the note in the match room is shown during the countdown:
  //   'full'    the sentence and the button
  //   'small'   the button alone, with an arrow that opens the sentence
  //   'hidden'  nothing, unless the match has been skipped and can be undone
  reminderSize: 'small',

  // The one match you pressed "Skip this match" on, so it is left alone.
  skippedMatchId: null,

  // Whether that skip came from someone in your party instead of from you.
  skippedByParty: false,

  // The newest party skip this browser has already dealt with, as
  // { matchId, at }. It is what stops a party's skip from coming straight
  // back after you press Undo.
  partySkipSeen: null,
};

/** Resolves to the current settings, with defaults for any never saved. */
function loadSettings() {
  return extensionApi.storage.local.get(DEFAULT_SETTINGS);
}

/** Saves the given settings, e.g. saveSettings({ autoRequeue: true }). */
function saveSettings(changes) {
  return extensionApi.storage.local.set(changes);
}

/** Calls `listener` with the full settings every time one of them changes. */
function onSettingsChanged(listener) {
  extensionApi.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
      loadSettings().then(listener);
    }
  });
}
