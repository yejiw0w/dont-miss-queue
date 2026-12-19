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

  // Whether the note in the match room is folded down to its button. null
  // means its arrow has never been pressed: see isNoteFolded below.
  noteFolded: null,

  // Left over from version 0.3.0, which had a size setting for the note in
  // the popup ('full', 'small' or 'hidden'). It is still read, in
  // isNoteFolded below, and never saved.
  reminderSize: null,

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

/**
 * Whether the note in the match room is folded down to its button. It is open
 * until you fold it with its arrow, and stays the way you left it. Someone
 * who picked Small or Hidden in version 0.3.0's popup, and hasn't pressed the
 * arrow since, has it folded.
 */
function isNoteFolded(settings) {
  return settings.noteFolded ?? (settings.reminderSize === 'small' || settings.reminderSize === 'hidden');
}
