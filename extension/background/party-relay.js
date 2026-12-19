// The one place the extension talks to anything other than FACEIT: the party
// relay, which passes "Skip this match" between the members of a party (see
// content/party-skip.js and shared/relay-address.js).
//
// The scripts on faceit.com ask this script to make the call, so that it goes
// out from the extension itself and not from FACEIT's page. Nothing is sent
// but the code in the address: no cookies, no page address, no body.

const RELAY_ANSWERS_WITHIN_MS = 4000;
const PARTY_CODE = /^[0-9a-f]{64}$/;

extensionApi.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.partyRelay) return false;
  callPartyRelay(message.partyRelay, message.code).then(respond);
  return true; // the answer comes later
});

/**
 * `action` is 'mark' (someone here pressed Skip) or 'read' (has anyone?).
 * Resolves to { ok: true, skippedAt } with the time of the newest press or
 * null, and to { ok: false } if the relay can't be reached or isn't set up.
 */
async function callPartyRelay(action, code) {
  if (!PARTY_RELAY_URL || !PARTY_CODE.test(code)) return { ok: false };
  try {
    const reply = await fetch(`${PARTY_RELAY_URL}/v1/skip/${code}`, {
      method: action === 'mark' ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(RELAY_ANSWERS_WITHIN_MS),
    });
    if (!reply.ok) return { ok: false };
    const { skippedAt } = await reply.json();
    return { ok: true, skippedAt: Number.isFinite(skippedAt) ? skippedAt : null };
  } catch {
    return { ok: false };
  }
}
