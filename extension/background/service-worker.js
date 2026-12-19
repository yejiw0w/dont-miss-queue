// Chrome runs the background as a service worker, which is one file. All this
// one does is load the others. Firefox never runs it: it loads the same files
// itself, from the "scripts" list under "background" in manifest.json. Keep
// the two lists the same.
importScripts(
  '../shared/settings.js',
  '../shared/relay-address.js',
  'toolbar-icon.js',
  'party-relay.js',
);
