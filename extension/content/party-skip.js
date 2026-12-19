// Passes "Skip this match" between the members of a party who have this
// extension, so that one press covers everyone. FACEIT queues the whole party
// when any one member presses Play, which means a skip only works if every
// member's copy of the extension holds back.
//
// Two browsers can't reach each other directly, so the press goes through the
// party relay (see shared/relay-address.js). What the relay is given is a code
// worked out from the match and the party. Every member arrives at the same
// code, and it can't be turned back into the match, the party or a player.
//
// Only a skip is passed on. Undo stays with the person who pressed it, so
// nothing that arrives from outside can ever put you in a queue.
//
// The relay is only used while you are in a match room as part of a party of
// two or more. Alone, or with no relay set up, none of this does anything.

const ASK_EVERY_MS = 2000; // how often the relay is asked while you are looking at the countdown
const LAST_LOOK_MS = 1000; // the longest a requeue waits for the relay after a dodge
const PARTY_LOOKUP_TRIES = 3; // FACEIT is asked this many times for the party before giving up
const PARTY_LOOKUP_GAP_MS = 1500;
const NO_ANSWER_AFTER_MS = 6000; // the background script gives the relay 4 seconds; this is the backstop

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `onSkip(matchId)` is called when someone in your party has skipped the
 * match. `onSettled()` is called when a question asked by settled() has its
 * answer.
 */
function createPartySkip({ onSkip, onSettled }) {
  // Per match, the code its party shares on the relay: a Promise while FACEIT
  // is being asked, then the code, or null when there is no party to tell.
  const codes = new Map();
  const lastLooks = new Map(); // per dodged match: 'looking', then 'done'

  let seen = null; // the newest party skip already dealt with, as { matchId, at }
  let unsent = null; // the match whose skip of yours the relay hasn't confirmed
  let sending = 0; // presses of yours on their way to the relay
  let listeningTo = null; // the match whose countdown is on screen
  let asking = false;
  let timer = null;

  function codeFor(matchId) {
    if (!codes.has(matchId)) {
      codes.set(matchId, findCode(matchId).catch(() => null).then((code) => {
        codes.set(matchId, code);
        return code;
      }));
    }
    return Promise.resolve(codes.get(matchId));
  }

  async function findCode(matchId) {
    for (let tries = 1; ; tries += 1) {
      try {
        const partyId = await findMyParty(matchId);
        return partyId ? await scramble(`dont-miss-queue party skip v1 ${matchId} ${partyId}`) : null;
      } catch (error) {
        if (tries >= PARTY_LOOKUP_TRIES) throw error;
        await pause(PARTY_LOOKUP_GAP_MS);
      }
    }
  }

  /** Asks the background script to call the relay; null if there is no answer. */
  async function callRelay(action, code) {
    try {
      const reply = await Promise.race([
        extensionApi.runtime.sendMessage({ partyRelay: action, code }),
        pause(NO_ANSWER_AFTER_MS),
      ]);
      return reply?.ok ? reply : null;
    } catch {
      return null; // the extension was reloaded or updated under this page
    }
  }

  const seenAt = (matchId) => (seen?.matchId === matchId ? seen.at : 0);

  function remember(matchId, at) {
    if (at <= seenAt(matchId)) return;
    seen = { matchId, at };
    saveSettings({ partySkipSeen: seen });
  }

  async function send(matchId, code) {
    sending += 1;
    const reply = await callRelay('mark', code);
    sending -= 1;
    if (reply?.skippedAt) {
      remember(matchId, reply.skippedAt); // your own press is not news to you
      if (unsent === matchId) unsent = null;
    }
  }

  /**
   * One call to the relay: tells it about your own skip if it hasn't heard
   * yet, otherwise asks whether anyone in the party has skipped.
   */
  async function look(matchId) {
    const code = await codeFor(matchId);
    if (!code) return;
    if (unsent === matchId) {
      if (sending === 0) await send(matchId, code);
      return;
    }
    const reply = await callRelay('read', code);
    // While a press of your own is on its way, the newest skip may be yours.
    if (!reply || sending > 0 || unsent === matchId) return;
    if (reply.skippedAt && reply.skippedAt > seenAt(matchId)) {
      remember(matchId, reply.skippedAt);
      onSkip(matchId);
    }
  }

  /** Asks once, then again every ASK_EVERY_MS for as long as the countdown is being looked at. */
  async function ask() {
    if (asking) return;
    clearTimeout(timer);
    timer = null;
    const matchId = listeningTo;
    if (!matchId || document.hidden) return;

    asking = true;
    try {
      await look(matchId);
    } finally {
      asking = false;
    }
    if (listeningTo && !document.hidden) {
      timer = setTimeout(ask, listeningTo === matchId ? ASK_EVERY_MS : 0);
    }
  }

  if (PARTY_RELAY_URL) {
    // A tab in the background isn't being looked at, so it doesn't ask. It
    // asks again the moment you come back to it, and settled() covers a
    // dodge that happens in between.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && listeningTo && !timer) ask();
    });
  }

  return {
    /** Hands over the saved record of the newest party skip already dealt with. */
    setSeen(saved) {
      const olderThanKnown = saved && seen && saved.matchId === seen.matchId && saved.at < seen.at;
      if (!olderThanKnown) seen = saved;
    },

    /** The countdown of this match is on screen: keep an ear out for its party. */
    listen(matchId) {
      if (!PARTY_RELAY_URL || listeningTo === matchId) return;
      listeningTo = matchId;
      ask();
    },

    stopListening() {
      listeningTo = null;
      clearTimeout(timer);
      timer = null;
    },

    /** You pressed "Skip this match": pass it on to your party. */
    tell(matchId) {
      if (!PARTY_RELAY_URL) return;
      unsent = matchId; // look() tries again if this first try doesn't get through
      codeFor(matchId).then((code) => {
        if (unsent !== matchId) return;
        if (code) send(matchId, code);
        else unsent = null;
      });
    },

    /** You pressed Undo: if the relay hasn't heard of your skip yet, it needn't. */
    untell() {
      unsent = null;
    },

    /**
     * Whether a dodged match may be requeued as far as your party goes. The
     * first call after a dodge asks the relay one last time, so a skip that
     * was pressed while this tab was in the background still counts, and
     * answers false. onSkip or onSettled is called when the relay has
     * answered, or after LAST_LOOK_MS if it hasn't: a slow relay must not
     * cost you your place in the queue.
     */
    settled(matchId) {
      if (!PARTY_RELAY_URL || codes.get(matchId) === null) return true;
      if (lastLooks.has(matchId)) return lastLooks.get(matchId) === 'done';

      lastLooks.set(matchId, 'looking');
      Promise.race([look(matchId), pause(LAST_LOOK_MS)]).catch(() => {}).then(() => {
        lastLooks.set(matchId, 'done');
        onSettled();
      });
      return false;
    },
  };
}

/** Turns text into 64 letters and digits that can't be turned back into it (SHA-256). */
async function scramble(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
