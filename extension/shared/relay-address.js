// Where the party relay lives: the small service that passes "Skip this
// match" between the members of a party who have this extension. Its code is
// in the relay/ folder next to extension/.
//
// Empty would mean there is no relay: party skips are then off, the extension
// makes no network requests of its own, and everything else works as usual.
// If the address is ever emptied or filled in again, what Firefox is told in
// manifest.json ("data_collection_permissions") has to change with it.
const PARTY_RELAY_URL = 'https://dont-miss-queue-relay.dontmissqueue.workers.dev';
