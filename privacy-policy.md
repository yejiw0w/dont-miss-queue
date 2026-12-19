# Don't Miss Queue: Privacy Policy

Last updated: 18 December 2026

Don't Miss Queue is a browser extension for faceit.com. It has no accounts, no
analytics and no advertising. It does not sell or share data.

## What stays in your browser

Kept in your browser's extension storage, on your own device:

- whether the extension is switched on
- how much of the note in the match room you chose to see
- the ID of the one match that was skipped, and whether you or your party
  skipped it
- the time of the last party skip the extension has already dealt with

Removing the extension removes them.

## What it does on faceit.com

On a FACEIT match room page it looks for the "Time to connect" countdown and
for a cancelled match, shows a note under the timer, and presses FACEIT's own
requeue button.

When a countdown starts it also reads two things from FACEIT, inside your
browser: the ID of the signed-in player, and the list of players in the match
with the party each one queued in. It uses them to tell whether you are in a
party. They are not stored and are not sent anywhere.

## What leaves your browser, and when

While you play alone: nothing.

In a party of two or more, the extension uses a relay service so that one
member's "Skip this match" reaches the others. While you are looking at the
countdown, and once at the moment a match is cancelled, it asks the relay
whether your party has skipped the match. If you press "Skip this match", it
tells the relay so.

What the relay receives is a code of 64 letters and digits. The code is worked
out in your browser from the match and your party with a one-way calculation
(SHA-256). The same code comes out for every member of your party, and it
cannot be turned back into the match, the party or a player. The relay stores
the time of the last skip for that code and deletes it 15 minutes later.

The relay does not receive your name, your nickname, your FACEIT ID, the match
ID, your cookies or the address of the page you are on. It has no accounts and
writes no logs.

## Who runs the relay

The developer of Don't Miss Queue runs it, on Cloudflare Workers. Like any web
service, Cloudflare handles the IP address a request comes from in order to
answer it. The relay's own code does not read or store that address.
Cloudflare's privacy policy is at https://www.cloudflare.com/privacypolicy/.

## How it is used

Only to pass a skip between the members of a party. It is not sold, not used
for advertising, not combined with anything else, and not shared with anyone.

## Third parties

Don't Miss Queue is not affiliated with or endorsed by FACEIT.

## Changes and contact

If this policy changes, the new version will be published at this address with
a new date. Questions go to the support address on the extension's page in the
store.
