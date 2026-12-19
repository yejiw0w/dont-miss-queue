// Everything this extension knows about how faceit.com is built: its URLs and
// its markup. FACEIT changes its site without notice, so when the extension
// stops working this is the file to fix. Nothing else reads the page directly.
//
// Checked against the live site on 16 Dec 2026.

// Match rooms live at /<language>/<game>/room/<match id>,
// e.g. /en/cs2/room/1-0a1b2c3d-..., sometimes followed by /scoreboard.
const ROOM_PATH = /\/room\/([\w-]+)/;

/** The match id if this tab is showing a match room, otherwise null. */
function currentMatchId() {
  const found = location.pathname.match(ROOM_PATH);
  return found ? found[1] : null;
}

// FACEIT's page is built from named components, and each one puts its name at
// the start of a class on the element it draws, for example
//   class="Ready__Container-sc-3a6b7489-0 dDWFoE"
// Everything after the name changes whenever FACEIT releases a new version.
// The name itself only changes if FACEIT renames the component, so the name is
// what we look for. It works in every language, unlike the text on the page.
function drawnBy(componentName) {
  return `[class^="${componentName}-"], [class*=" ${componentName}-"]`;
}

// The "Time to connect" countdown shown while players join the server.
const CONNECT_COUNTDOWN = drawnBy('Ready__Container');

// The "Priority Requeue Activated!" card. FACEIT shows it in the room of a
// cancelled matchmaking match, and only to the players who were in that match.
const REQUEUE_CARD = drawnBy('MatchRoomCancelled__StyledCard');

// The "Play" button on that card. Pressing it takes you to the matchmaking
// page with FACEIT's own auto-join switched on, which puts you in the queue.
const REQUEUE_BUTTON = drawnBy('MatchRoomCancelled__StyledButton');

/**
 * What the match room on screen is showing:
 *   'connecting'  the countdown for players to connect to the server
 *   'cancelled'   the match was called off and FACEIT is offering a requeue
 *   null          anything else: loading, voting, in game, finished, no room
 */
function readMatchState() {
  if (document.querySelector(REQUEUE_CARD)) return 'cancelled';
  if (document.querySelector(CONNECT_COUNTDOWN)) return 'connecting';
  return null;
}

/** The button that puts you back in the queue, or null if it isn't on the page. */
function findQueueButton() {
  return document.querySelector(REQUEUE_BUTTON);
}

/**
 * Puts `element` inside the countdown block, straight under the timer. The
 * block holds two headings ("Time to connect" and the time) and then the
 * server and map, so "under the timer" means after the last heading.
 * Does nothing if the element is already there or there is no countdown.
 */
function placeUnderCountdown(element) {
  const block = document.querySelector(CONNECT_COUNTDOWN);
  if (!block) return;

  const headings = [...block.children].filter((child) => /^H[1-6]$/.test(child.tagName));
  const timer = headings[headings.length - 1] ?? null;
  const alreadyThere = element.parentNode === block && element.previousElementSibling === timer;
  if (!alreadyThere) {
    block.insertBefore(element, timer ? timer.nextSibling : block.firstChild);
  }
}

// FACEIT's own data service, which its pages read from. The extension reads
// two things from it, and only when a party relay is set up (see
// shared/relay-address.js): who is signed in, and who is in the match. Both
// answer to the page's own sign-in, so no login token is read or sent.
//
// Read on the live site on 17 and 18 Dec 2026, from finished matches.
const SIGNED_IN_PLAYER = '/api/users/v1/sessions/me';
const matchDetails = (matchId) => `/api/match/v2/match/${encodeURIComponent(matchId)}`;

let myPlayerId = null; // asked for once, then remembered while this page stays open

async function readFromFaceit(address) {
  const reply = await fetch(address, { headers: { accept: 'application/json' } });
  if (!reply.ok) throw new Error(`FACEIT answered ${reply.status} for ${address}`);
  return (await reply.json()).payload;
}

/**
 * FACEIT's id for the party you are in for this match, or null if you queued
 * alone, are not one of the match's players, or FACEIT doesn't say (it gives
 * no parties for tournament matches).
 *
 * FACEIT lists every player of a match with the id of the party they queued
 * in, and a player who queued alone is a party of one.
 */
async function findMyParty(matchId) {
  myPlayerId ??= (await readFromFaceit(SIGNED_IN_PLAYER)).id;
  const match = await readFromFaceit(matchDetails(matchId));

  for (const team of Object.values(match.teams ?? {})) {
    const players = team.roster ?? [];
    const me = players.find((player) => player.id === myPlayerId);
    if (!me) continue;
    const together = players.filter((player) => player.partyId === me.partyId).length;
    return me.partyId && together > 1 ? me.partyId : null;
  }
  return null;
}
